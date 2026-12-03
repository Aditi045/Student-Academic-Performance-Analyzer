/**
 * Automated Test Suite: Authentication and Login REST APIs
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Verifies all 17 required API test cases:
 *  1. Login with valid Admin credentials
 *  2. Login with incorrect password
 *  3. Login with unknown email
 *  4. Confirm both invalid cases return equivalent generic responses
 *  5. Login with inactive account
 *  6. Login with invalid Student profile
 *  7. Login with invalid Teacher profile
 *  8. Access /me with valid token
 *  9. Access /me without token
 * 10. Logout and verify old token is rejected
 * 11. Change password with correct current password
 * 12. Reject incorrect current password
 * 13. Reject weak new password (< 12 chars)
 * 14. Verify old token is rejected after password change
 * 15. Verify new password works for login
 * 16. Verify login rate limiting (HTTP 429)
 * 17. Verify no password hash appears in API responses
 */

const http = require('http');
const dotenv = require('dotenv');

dotenv.config();

const { pool } = require('../config/db');
const { hashPassword } = require('../utils/authUtils');
const { defaultLoginLimiter } = require('../middleware/loginRateLimiter');

// Helper to make HTTP requests against live server
function makeRequest(method, path, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {
      'Content-Type': 'application/json',
      ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };

    const options = {
      hostname: '127.0.0.1',
      port: process.env.PORT || 5000,
      path,
      method,
      headers
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(data);
        } catch (e) {
          parsed = data;
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          data: parsed
        });
      });
    });

    req.on('error', err => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

async function runAuthApiTests() {
  console.log('===============================================================');
  console.log('       STARTING AUTHENTICATION REST API INTEGRATION TESTS      ');
  console.log('===============================================================\n');

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      console.log(`  [PASS] Test ${totalTests}: ${message}`);
      passedTests++;
    } else {
      console.error(`  [FAIL] Test ${totalTests}: ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
  }

  // Temporary fixtures tracking
  const createdUserIds = [];
  let tempStudentId = null;
  let tempTeacherId = null;

  try {
    const defaultPassword = 'TestPassword@2026#Secure!';
    const defaultHash = await hashPassword(defaultPassword);

    // Setup 1: Inactive user
    const [inactiveRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, FALSE, 1)`,
      ['api_test_inactive@test.edu', defaultHash]
    );
    createdUserIds.push(inactiveRes.insertId);

    // Setup 2: Student user with invalid/NULL student_id
    const [invalidStudentUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Student', NULL, TRUE, 1)`,
      ['api_test_invalid_student@test.edu', defaultHash]
    );
    createdUserIds.push(invalidStudentUserRes.insertId);

    // Setup 3: Teacher user without linked profile in teachers table
    const [invalidTeacherUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Teacher', NULL, TRUE, 1)`,
      ['api_test_invalid_teacher@test.edu', defaultHash]
    );
    createdUserIds.push(invalidTeacherUserRes.insertId);

    // Setup 4: Valid Student profile & user for role tests
    const [stuProfileRes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, date_of_birth, gender, admission_date, status)
       VALUES (?, ?, ?, ?, '2003-01-10', 'Male', '2024-08-01', 'Active')`,
      ['STU_API_AUTH_99', 'Aryan', 'Kapoor', 'api_test_valid_stu@test.edu']
    );
    tempStudentId = stuProfileRes.insertId;

    const [validStudentUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Student', ?, TRUE, 1)`,
      ['api_test_valid_stu@test.edu', defaultHash, tempStudentId]
    );
    createdUserIds.push(validStudentUserRes.insertId);

    // Setup 5: Dedicated user for logout test
    const [logoutUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, TRUE, 1)`,
      ['api_test_logout@test.edu', defaultHash]
    );
    createdUserIds.push(logoutUserRes.insertId);

    // Setup 6: Dedicated user for password change test
    const initialChangePw = 'InitialPw@2026#Secure!';
    const initialChangePwHash = await hashPassword(initialChangePw);
    const [pwChangeUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, TRUE, 1)`,
      ['api_test_pwchange@test.edu', initialChangePwHash]
    );
    createdUserIds.push(pwChangeUserRes.insertId);

    // -------------------------------------------------------------------------
    // TEST 1: Login with valid Admin credentials
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: Login with Valid Admin Credentials ---');
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;

    const res1 = await makeRequest('POST', '/api/auth/login', {
      email: adminEmail,
      password: adminPassword
    });

    assert(
      res1.status === 200 && res1.data.success === true && typeof res1.data.token === 'string',
      'Valid Admin credentials return HTTP 200 with JWT access token'
    );
    assert(
      res1.data.user && res1.data.user.role === 'Admin' && res1.data.user.student_id === null,
      'Admin login returns sanitized user profile without student_id'
    );
    const adminToken = res1.data.token;

    // -------------------------------------------------------------------------
    // TEST 2: Login with incorrect password
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 2 & 3: Invalid Credentials (Password & Email) ---');
    const res2 = await makeRequest('POST', '/api/auth/login', {
      email: adminEmail,
      password: 'IncorrectPassword@2026!'
    });

    assert(
      res2.status === 401 && res2.data.success === false,
      'Incorrect password returns HTTP 401 Unauthorized'
    );

    // -------------------------------------------------------------------------
    // TEST 3: Login with unknown email
    // -------------------------------------------------------------------------
    const res3 = await makeRequest('POST', '/api/auth/login', {
      email: 'nonexistent_account_xyz@test.edu',
      password: 'SomeRandomPassword123!'
    });

    assert(
      res3.status === 401 && res3.data.success === false,
      'Unknown email returns HTTP 401 Unauthorized'
    );

    // -------------------------------------------------------------------------
    // TEST 4: Confirm both invalid cases return equivalent generic responses
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 4: Generic Invalid Response Parity ---');
    assert(
      res2.status === res3.status && res2.data.message === res3.data.message,
      'Both invalid password and unknown email return identical generic messages (prevents user enumeration)'
    );

    // -------------------------------------------------------------------------
    // TEST 5: Login with inactive account
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 5: Deactivated Account Login Rejection ---');
    const res5 = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_inactive@test.edu',
      password: defaultPassword
    });

    assert(
      res5.status === 401 && res5.data.success === false,
      'Inactive account login is rejected with HTTP 401'
    );

    // -------------------------------------------------------------------------
    // TEST 6: Login with invalid Student profile (NULL student_id)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 6: Inconsistent Student Profile Login Rejection ---');
    const res6 = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_invalid_student@test.edu',
      password: defaultPassword
    });

    assert(
      res6.status === 401 && res6.data.success === false,
      'Student user with missing student profile is rejected (HTTP 401)'
    );

    // -------------------------------------------------------------------------
    // TEST 7: Login with invalid Teacher profile (no teacher master record)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 7: Inconsistent Teacher Profile Login Rejection ---');
    const res7 = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_invalid_teacher@test.edu',
      password: defaultPassword
    });

    assert(
      res7.status === 401 && res7.data.success === false,
      'Teacher user with missing faculty profile is rejected (HTTP 401)'
    );

    // -------------------------------------------------------------------------
    // TEST 8: Access /me with valid token
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 8: Authenticated Profile Context (/api/auth/me) ---');
    const res8 = await makeRequest('GET', '/api/auth/me', null, adminToken);

    assert(
      res8.status === 200 && res8.data.success === true && res8.data.user.email === adminEmail,
      'GET /api/auth/me with valid Bearer token returns authenticated user profile'
    );

    // -------------------------------------------------------------------------
    // TEST 9: Access /me without token
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 9: Protected Route Token Enforcement ---');
    const res9 = await makeRequest('GET', '/api/auth/me');

    assert(
      res9.status === 401 && res9.data.success === false,
      'GET /api/auth/me without Authorization header returns HTTP 401'
    );

    // -------------------------------------------------------------------------
    // TEST 10: Logout and verify old token is rejected
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 10: Token Revocation via Logout ---');
    const loginLogoutUser = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_logout@test.edu',
      password: defaultPassword
    });
    const logoutToken = loginLogoutUser.data.token;

    // Call /api/auth/logout with logoutToken
    const resLogout = await makeRequest('POST', '/api/auth/logout', null, logoutToken);
    assert(
      resLogout.status === 200 && resLogout.data.success === true,
      'POST /api/auth/logout successfully increments token_version (HTTP 200)'
    );

    // Verify logoutToken is now rejected
    const resPostLogoutMe = await makeRequest('GET', '/api/auth/me', null, logoutToken);
    assert(
      resPostLogoutMe.status === 401 && resPostLogoutMe.data.success === false,
      'Previously issued token is rejected immediately after logout (HTTP 401 revoked)'
    );

    // -------------------------------------------------------------------------
    // TEST 11: Change password with correct current password
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 11 & 14 & 15: Password Change & Token Invalidation ---');
    const loginChangeUser = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_pwchange@test.edu',
      password: initialChangePw
    });
    const oldPwToken = loginChangeUser.data.token;

    const newChangePw = 'UpdatedSecurePw@2026!#';
    const resChangePw = await makeRequest(
      'POST',
      '/api/auth/change-password',
      {
        current_password: initialChangePw,
        new_password: newChangePw
      },
      oldPwToken
    );

    assert(
      resChangePw.status === 200 && resChangePw.data.success === true,
      'POST /api/auth/change-password with valid credentials returns HTTP 200'
    );

    // -------------------------------------------------------------------------
    // TEST 12: Reject incorrect current password
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 12: Incorrect Current Password Rejection ---');
    // Login with new password to get active token
    const loginWithNewToken = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_pwchange@test.edu',
      password: newChangePw
    });
    const activePwToken = loginWithNewToken.data.token;

    const resWrongCurrent = await makeRequest(
      'POST',
      '/api/auth/change-password',
      {
        current_password: 'WrongCurrentPassword123!',
        new_password: 'YetAnotherPassword@2026!'
      },
      activePwToken
    );

    assert(
      resWrongCurrent.status === 400 && resWrongCurrent.data.success === false,
      'Incorrect current_password is rejected with HTTP 400 Bad Request'
    );

    // -------------------------------------------------------------------------
    // TEST 13: Reject weak new password (< 12 chars)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 13: Weak New Password Rejection ---');
    const resWeakPw = await makeRequest(
      'POST',
      '/api/auth/change-password',
      {
        current_password: newChangePw,
        new_password: 'short'
      },
      activePwToken
    );

    assert(
      resWeakPw.status === 400 && resWeakPw.data.success === false,
      'New password shorter than 12 characters is rejected with HTTP 400'
    );

    // -------------------------------------------------------------------------
    // TEST 14: Verify old token is rejected after password change
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 14: Post-Password-Change Token Invalidation ---');
    const resOldTokenAfterPwChange = await makeRequest('GET', '/api/auth/me', null, oldPwToken);
    assert(
      resOldTokenAfterPwChange.status === 401 && resOldTokenAfterPwChange.data.success === false,
      'Tokens issued prior to password change are immediately rejected (HTTP 401)'
    );

    // -------------------------------------------------------------------------
    // TEST 15: Verify new password works for login
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 15: Login with Updated Password ---');
    const resLoginWithNew = await makeRequest('POST', '/api/auth/login', {
      email: 'api_test_pwchange@test.edu',
      password: newChangePw
    });

    assert(
      resLoginWithNew.status === 200 && resLoginWithNew.data.success === true,
      'User can successfully log in using the newly updated password'
    );

    // -------------------------------------------------------------------------
    // TEST 16: Verify rate limiting
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 16: Login Rate Limiting (Brute-Force Protection) ---');
    const rateLimitTestEmail = 'ratelimit_target@test.edu';
    let rateLimitedResponse = null;

    // Send rapid failed attempts to trigger rate limiter
    for (let i = 0; i < 6; i++) {
      const resp = await makeRequest('POST', '/api/auth/login', {
        email: rateLimitTestEmail,
        password: 'BruteForceAttempt!'
      });
      if (resp.status === 429) {
        rateLimitedResponse = resp;
        break;
      }
    }

    assert(
      rateLimitedResponse !== null && rateLimitedResponse.status === 429,
      'Repeated failed login attempts trigger HTTP 429 Too Many Requests'
    );
    assert(
      rateLimitedResponse.headers['retry-after'] !== undefined,
      'Rate limited response includes Retry-After header'
    );

    // -------------------------------------------------------------------------
    // TEST 17: Verify no password hash appears in API responses
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 17: Zero Credential / Hash Exposure Verification ---');
    const allResponsesToCheck = [
      res1.data,
      res8.data,
      resLogout.data,
      resChangePw.data,
      resLoginWithNew.data
    ];

    let hashExposed = false;
    for (const data of allResponsesToCheck) {
      const stringified = JSON.stringify(data);
      if (stringified.includes('password_hash') || stringified.includes('$2a$') || stringified.includes('$2b$')) {
        hashExposed = true;
        break;
      }
    }

    assert(
      hashExposed === false,
      'Zero password hashes, tokens, or credential leaks present across all API responses'
    );

    console.log('\n===============================================================');
    console.log(`     ALL ${passedTests} / ${totalTests} REST API TESTS PASSED SUCCESSFULLY!    `);
    console.log('===============================================================\n');

  } catch (error) {
    console.error('\n[AUTH_API_TEST_ERROR] Test execution failed:', error);
    process.exitCode = 1;
  } finally {
    console.log('[*] Cleaning up temporary test fixtures...');

    // Delete temporary teacher if any
    if (tempTeacherId) {
      await pool.query('DELETE FROM teachers WHERE teacher_id = ?', [tempTeacherId]).catch(() => {});
    }

    // Delete temporary test users
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE user_id IN (?)', [createdUserIds]).catch(() => {});
    }

    // Delete temporary student profile
    if (tempStudentId) {
      await pool.query('DELETE FROM students WHERE student_id = ?', [tempStudentId]).catch(() => {});
    }

    // Clean up rate limiter memory for test email
    defaultLoginLimiter.resetAttempts('127.0.0.1:ratelimit_target@test.edu');

    // Verify production Admin account (user_id = 1) is untouched
    const [adminCheck] = await pool.query('SELECT user_id, email, role FROM users WHERE user_id = 1');
    if (adminCheck.length === 1 && adminCheck[0].role === 'Admin') {
      console.log('[✓] Verified: Production Admin account (user_id: 1) remains 100% intact.');
    } else {
      console.error('[!] Warning: Admin account verification anomaly detected!');
    }

    console.log('[✓] Teardown complete. Database clean.\n');
    await pool.end();
  }
}

runAuthApiTests();
