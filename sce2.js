import http from 'k6/http';
import { check,sleep } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';

const BASE_URL = 'https://quickpizza.grafana.com';
const PASSWORD = 'TestPassword123!';

// Predefined login accounts
const LOGIN_USERS = new SharedArray('login users', function () {
    const data = JSON.parse(open('./data.json'));

    return data.users;
});

const setupRegistrationFailures = new Counter('setup_registration_failures');

const JSON_HEADERS = {
    'Content-Type': 'application/json',
};

// Custom metrics
const registrationSuccess = new Counter('registration_success');
const registrationFailure = new Counter('registration_failure');

const loginSuccess = new Counter('login_success');
const loginFailure = new Counter('login_failure');

const ratingSuccess = new Counter('rating_success');
const ratingFailure = new Counter('rating_failure');

const logoutCompleted = new Counter('logout_local_completed');

export const options = {
    scenarios: {
        register_users: {
            executor: 'shared-iterations',
            exec: 'registerUser',
            vus: 5,
            iterations: 5,
            //maxDuration: '30s',
        },

        user_workflow: {
            executor: 'constant-arrival-rate',
            exec: 'userWorkflow',
            rate: 5,
            timeUnit: '1s',
            duration: '30s',
            preAllocatedVUs: 10,
            maxVUs: 10,
        },
    },

    thresholds: {
        http_req_failed: ['rate<0.05'],
        checks: ['rate>0.95'],
        login_failure: ['count==0'],
        registration_failure: ['count==0'],
        rating_failure: ['count==0'],
        dropped_iterations: ['count==0'],
    },
};
/*
//Setup: Register 10 users
export function setup() {
    const registeredUsers = [];

    for (const user of LOGIN_USERS) {
        const response = http.post(
            `${BASE_URL}/api/users`,
            JSON.stringify({
                username: user.username,
                password: user.password,
            }),
            {
                headers: {
                    'Content-Type': 'application/json',
                },
                tags: {
                    operation: 'setup_registration',
                },
            }
        );

        const success = check(response, {
            'Setup registration successful': (r) =>
                r.status === 201,
        });

        if (success) {
            registeredUsers.push(user);

            console.log(
                `Registered: ${user.username}`
            );
        } else {
            setupRegistrationFailures.add(1);

            console.error(
                `Registration failed | User: ${user.username}` +
                ` | Status: ${response.status}` +
                ` | Response: ${response.body}`
            );
        }
    }

    console.log(
        `Setup completed: ${registeredUsers.length}/${LOGIN_USERS.length} accounts registered`
    );

    if (registeredUsers.length === 0) {
        throw new Error(
            'No users registered successfully. Stopping test.'
        );
    }

    return {
        registeredUsers,
    };
}
*/
// Scenario 1: Register 5 new accounts
export function registerUser() {
    const iteration = exec.scenario.iterationInTest;

    const username =
        `k6_${Date.now()}_${iteration}@example.com`;

    const response = http.post(
        `${BASE_URL}/api/users`,
        JSON.stringify({
            username,
            password: PASSWORD,
        }),
        {
            headers: JSON_HEADERS,
            tags: { operation: 'register' },
        }
    );

    const passed = check(response, {
        'Registration successful': (r) => r.status === 201,
    });

    if (passed) {
        registrationSuccess.add(1);
        console.log(`Registration successful: ${username}`);
    }
	else {
        registrationFailure.add(1);
        console.error(
            `Registration failed | User: ${username}` +
            ` | Status: ${response.status}` +
            ` | Response: ${response.body}`
        );
    }
}

// Scenario 2: Login -> Create rating -> Logout
export function userWorkflow(data) {
    const users = LOGIN_USERS;

    const user = users[
        (exec.vu.idInTest - 1) % users.length
    ];
	
    // STEP 1: Login
	sleep(1);
    const loginResponse = http.post(
        `${BASE_URL}/api/users/token/login`,
        JSON.stringify({
            username: user.username,
            password: user.password,
        }),
        {
            headers: JSON_HEADERS,
            tags: { operation: 'login' },
        }
    );
	
    const authenticated = check(loginResponse, {
        'Login successful': (r) => r.status === 200,
    });

    if (!authenticated) {
        loginFailure.add(1);

        console.error(
            `Login failed | User: ${user.username}` +
            ` | Status: ${loginResponse.status}` +
            ` | Response: ${loginResponse.body}`
        );

        return;
    }

    // STEP 2: Extract token
    let token;

    try {
        token = loginResponse.json('token');
    } 
	catch (error) {
        loginFailure.add(1);

        console.error(
            `Token parsing failed | User: ${user.username}`
        );

        return;
    }

    if (typeof token !== 'string' || token.length === 0) {
        loginFailure.add(1);

        console.error(
            `Token missing | User: ${user.username}`
        );

        return;
    }

    loginSuccess.add(1);
    console.log(`Login successful: ${user.username}`);

    // STEP 3: Create rating
    const ratingResponse = http.post(
        `${BASE_URL}/api/ratings`,
        JSON.stringify({
            stars: 5,
            pizza_id: 1,
        }),
        {
            headers: {
                ...JSON_HEADERS,
                Authorization: `Bearer ${token}`,
            },
            tags: { operation: 'create_rating' },
        }
    );

    const ratingCreated = check(ratingResponse, {
        'Rating created successfully': (r) =>
            r.status === 201,
    });
	sleep(1);
	
    if (ratingCreated) {
        ratingSuccess.add(1);

        console.log(
            `Rating created: ${user.username}`
        );
    } else {
        ratingFailure.add(1);

        console.error(
            `Rating failed | User: ${user.username}` +
            ` | Status: ${ratingResponse.status}` +
            ` | Response: ${ratingResponse.body}`
        );
    }

    // STEP 4: Logout
    token = null;

    logoutCompleted.add(1);
    console.log(`Logout completed: ${user.username}`);
	sleep(1);
}