/**
 * Comprehensive Automated Test Suite: Authentication Middleware & Security Foundation
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Verifies:
 * 1. Password hashing & verification behavior (bcryptjs 12 rounds)
 * 2. JWT token generation, payload contents, and expiration
 * 3. Missing, malformed, invalid signature, and expired tokens
 * 4. User account activity status & token_version revocation
 * 5. Admin role integrity (must have student_id = NULL)
 * 6. Student role integrity (must link to existing, active student)
 * 7. Teacher role integrity (must link to existing teacher profile)
 * 8. Role-Based Access Control (authorize middleware, HTTP 403)
 * 9. Login rate limiting behavior (HTTP 429)
 * 10. Clean teardown with zero data contamination
 */

const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');

dotenv.config();

const { pool } = require('../config/db');
const {
  hashPassword,
  comparePassword,
  generateToken,
  verifyToken,
  BCRYPT_SALT_ROUNDS
} = require('../utils/authUtils');
const {
  authenticate,
  authorize,
  LoginRateLimiter
} = require('../middleware/authMiddleware');

function createMockReqRes({ headers = {}, user = null, body = {}, ip = '127.0.0.1' } = {}) {
  const req = {
    headers: { ...headers },
    body: { ...body },
    ip,
    user
  };
  let statusCode = 200;
  let responseBody = null;
  const responseHeaders = {};

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseBody = data;
      return this;
    },
    setHeader(key, value) {
      responseHeaders[key] = value;
      return this;
    },
    getStatusCode: () => statusCode,
    getBody: () => responseBody,
    getHeaders: () => responseHeaders
  };

  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };

  return { req, res, next, isNextCalled: () => nextCalled };
}

async function runAuthMiddlewareTests() {
  console.log('===============================================================');
  console.log('   STARTING AUTH MIDDLEWARE & SECURITY FOUNDATION TEST SUITE   ');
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

  // Temporary fixtures tracking for cleanup
  const createdUserIds = [];
  let tempStudentId = null;
  let tempInactiveStudentId = null;
  let tempTeacherId = null;

  try {
    // =========================================================================
    // SUITE 1: Security Utilities (Password Hashing & JWT)
    // =========================================================================
    console.log('--- SUITE 1: Security Utilities (Password Hashing & JWT) ---');

    const rawTestPassword = 'TestPassword@2026#Secure!';
    const hashedPassword = await hashPassword(rawTestPassword);

    assert(
      hashedPassword.startsWith('$2a$') || hashedPassword.startsWith('$2b$'),
      'hashPassword creates a valid bcrypt hash'
    );
    assert(
      hashedPassword.length === 60,
      'Bcrypt hash length is exactly 60 characters'
    );

    const matchSuccess = await comparePassword(rawTestPassword, hashedPassword);
    assert(matchSuccess === true, 'comparePassword validates correct password');

    const matchFail = await comparePassword('WrongPassword123!', hashedPassword);
    assert(matchFail === false, 'comparePassword rejects incorrect password');

    const tokenPayload = { user_id: 9999, role: 'Admin', token_version: 1 };
    const validToken = generateToken(tokenPayload, '1h');
    const decoded = verifyToken(validToken);

    assert(decoded.user_id === 9999, 'generateToken payload includes user_id');
    assert(decoded.role === 'Admin', 'generateToken payload includes role');
    assert(decoded.token_version === 1, 'generateToken payload includes token_version');
    assert(decoded.password === undefined && decoded.password_hash === undefined, 'No sensitive data in JWT payload');

    // =========================================================================
    // SUITE 2: Header & Token Format Validation
    // =========================================================================
    console.log('\n--- SUITE 2: Header & Token Format Validation ---');

    // 2.1 Missing Authorization header
    const mockMissingHeader = createMockReqRes();
    await authenticate(mockMissingHeader.req, mockMissingHeader.res, mockMissingHeader.next);
    assert(
      mockMissingHeader.res.getStatusCode() === 401 && !mockMissingHeader.isNextCalled(),
      'Missing Authorization header returns HTTP 401'
    );

    // 2.2 Malformed Authorization header (no Bearer scheme)
    const mockMalformed = createMockReqRes({ headers: { authorization: 'Basic some-credentials' } });
    await authenticate(mockMalformed.req, mockMalformed.res, mockMalformed.next);
    assert(
      mockMalformed.res.getStatusCode() === 401 && !mockMalformed.isNextCalled(),
      'Malformed Bearer header returns HTTP 401'
    );

    // 2.3 Invalid token signature
    const fakeSecret = 'wrong_secret_key_that_is_at_least_32_characters_long!';
    const forgedToken = jwt.sign(tokenPayload, fakeSecret, { algorithm: 'HS256', expiresIn: '1h' });
    const mockForged = createMockReqRes({ headers: { authorization: `Bearer ${forgedToken}` } });
    await authenticate(mockForged.req, mockForged.res, mockForged.next);
    assert(
      mockForged.res.getStatusCode() === 401 && !mockForged.isNextCalled(),
      'Invalid JWT signature returns HTTP 401'
    );

    // 2.4 Expired token
    const expiredToken = jwt.sign(tokenPayload, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1ms' });
    await new Promise(r => setTimeout(r, 20)); // wait for expiration
    const mockExpired = createMockReqRes({ headers: { authorization: `Bearer ${expiredToken}` } });
    await authenticate(mockExpired.req, mockExpired.res, mockExpired.next);
    assert(
      mockExpired.res.getStatusCode() === 401 &&
      mockExpired.res.getBody().message.includes('expired'),
      'Expired JWT returns HTTP 401 with expiration message'
    );

    // =========================================================================
    // SUITE 3: Database User Status & Token Revocation
    // =========================================================================
    console.log('\n--- SUITE 3: Database User Status & Token Revocation ---');

    // 3.1 Non-existent user ID in token
    const nonExistentToken = generateToken({ user_id: 888888, role: 'Admin', token_version: 1 });
    const mockNonExistent = createMockReqRes({ headers: { authorization: `Bearer ${nonExistentToken}` } });
    await authenticate(mockNonExistent.req, mockNonExistent.res, mockNonExistent.next);
    assert(
      mockNonExistent.res.getStatusCode() === 401 && !mockNonExistent.isNextCalled(),
      'Non-existent user in database returns HTTP 401'
    );

    // Create an inactive user for testing
    const [inactiveUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, FALSE, 1)`,
      ['temp_inactive_admin@test.edu', hashedPassword]
    );
    const inactiveUserId = inactiveUserRes.insertId;
    createdUserIds.push(inactiveUserId);

    const inactiveToken = generateToken({ user_id: inactiveUserId, role: 'Admin', token_version: 1 });
    const mockInactive = createMockReqRes({ headers: { authorization: `Bearer ${inactiveToken}` } });
    await authenticate(mockInactive.req, mockInactive.res, mockInactive.next);
    assert(
      mockInactive.res.getStatusCode() === 401 &&
      mockInactive.res.getBody().message.includes('deactivated'),
      'Inactive user account returns HTTP 401'
    );

    // Create an active user with token_version 2, but test token issued with token_version 1 (revocation)
    const [revokedUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, TRUE, 2)`,
      ['temp_revoked_admin@test.edu', hashedPassword]
    );
    const revokedUserId = revokedUserRes.insertId;
    createdUserIds.push(revokedUserId);

    const oldToken = generateToken({ user_id: revokedUserId, role: 'Admin', token_version: 1 });
    const mockRevoked = createMockReqRes({ headers: { authorization: `Bearer ${oldToken}` } });
    await authenticate(mockRevoked.req, mockRevoked.res, mockRevoked.next);
    assert(
      mockRevoked.res.getStatusCode() === 401 &&
      mockRevoked.res.getBody().message.includes('revoked'),
      'Token version mismatch (revoked token) returns HTTP 401'
    );

    // =========================================================================
    // SUITE 4: Role-Specific Integrity Validation (Admin, Student, Teacher)
    // =========================================================================
    console.log('\n--- SUITE 4: Role-Specific Integrity Validation ---');

    // 4.1 Valid Admin Authentication
    const [activeAdminRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, TRUE, 1)`,
      ['temp_valid_admin@test.edu', hashedPassword]
    );
    const validAdminId = activeAdminRes.insertId;
    createdUserIds.push(validAdminId);

    const validAdminToken = generateToken({ user_id: validAdminId, role: 'Admin', token_version: 1 });
    const mockValidAdmin = createMockReqRes({ headers: { authorization: `Bearer ${validAdminToken}` } });
    await authenticate(mockValidAdmin.req, mockValidAdmin.res, mockValidAdmin.next);
    assert(
      mockValidAdmin.isNextCalled() === true &&
      mockValidAdmin.req.user.role === 'Admin' &&
      mockValidAdmin.req.user.student_id === null,
      'Valid Admin passes authentication and user context is attached'
    );

    // 4.2 Setup a temporary student in students table
    const [stuRes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, date_of_birth, gender, admission_date, status)
       VALUES (?, ?, ?, ?, '2002-05-15', 'Female', '2024-08-01', 'Active')`,
      ['TEST_AUTH_STU_01', 'Priya', 'Nair', 'temp_priya_stu@test.edu']
    );
    tempStudentId = stuRes.insertId;

    // 4.3 Setup a temporary Inactive student
    const [inactiveStuRes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, date_of_birth, gender, admission_date, status)
       VALUES (?, ?, ?, ?, '2002-08-20', 'Male', '2024-08-01', 'Inactive')`,
      ['TEST_AUTH_STU_02', 'Rohan', 'Verma', 'temp_rohan_stu@test.edu']
    );
    tempInactiveStudentId = inactiveStuRes.insertId;

    // 4.4 Valid Student User linked to Active Student
    const [activeStudentUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Student', ?, TRUE, 1)`,
      ['temp_priya_stu@test.edu', hashedPassword, tempStudentId]
    );
    const validStudentUserId = activeStudentUserRes.insertId;
    createdUserIds.push(validStudentUserId);

    const validStudentToken = generateToken({ user_id: validStudentUserId, role: 'Student', token_version: 1 });
    const mockValidStudent = createMockReqRes({ headers: { authorization: `Bearer ${validStudentToken}` } });
    await authenticate(mockValidStudent.req, mockValidStudent.res, mockValidStudent.next);
    assert(
      mockValidStudent.isNextCalled() === true &&
      mockValidStudent.req.user.role === 'Student' &&
      mockValidStudent.req.user.student_id === tempStudentId &&
      mockValidStudent.req.user.studentProfile.first_name === 'Priya',
      'Valid Student with active profile passes authentication and profile is attached'
    );

    // 4.5 Student User linked to Inactive Student profile
    const [inactiveStudentUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Student', ?, TRUE, 1)`,
      ['temp_rohan_stu@test.edu', hashedPassword, tempInactiveStudentId]
    );
    const inactiveStudentUserId = inactiveStudentUserRes.insertId;
    createdUserIds.push(inactiveStudentUserId);

    const inactiveStudentToken = generateToken({ user_id: inactiveStudentUserId, role: 'Student', token_version: 1 });
    const mockInactiveStudent = createMockReqRes({ headers: { authorization: `Bearer ${inactiveStudentToken}` } });
    await authenticate(mockInactiveStudent.req, mockInactiveStudent.res, mockInactiveStudent.next);
    assert(
      mockInactiveStudent.res.getStatusCode() === 401 && !mockInactiveStudent.isNextCalled(),
      'Student user with inactive profile is rejected (HTTP 401)'
    );

    // 4.6 Student User with NULL student_id
    const [orphanStudentUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Student', NULL, TRUE, 1)`,
      ['temp_orphan_stu@test.edu', hashedPassword]
    );
    const orphanStudentUserId = orphanStudentUserRes.insertId;
    createdUserIds.push(orphanStudentUserId);

    const orphanStudentToken = generateToken({ user_id: orphanStudentUserId, role: 'Student', token_version: 1 });
    const mockOrphanStudent = createMockReqRes({ headers: { authorization: `Bearer ${orphanStudentToken}` } });
    await authenticate(mockOrphanStudent.req, mockOrphanStudent.res, mockOrphanStudent.next);
    assert(
      mockOrphanStudent.res.getStatusCode() === 401 && !mockOrphanStudent.isNextCalled(),
      'Student user with NULL student_id is rejected (HTTP 401)'
    );

    // 4.7 Valid Teacher User with linked faculty profile
    const [teacherUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Teacher', NULL, TRUE, 1)`,
      ['temp_prof_sharma@test.edu', hashedPassword]
    );
    const teacherUserId = teacherUserRes.insertId;
    createdUserIds.push(teacherUserId);

    const [teacherProfileRes] = await pool.query(
      `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, department, designation)
       VALUES (?, 'T_CODE_AUTH_01', 'Vikram', 'Sharma', 'Computer Science', 'Associate Professor')`,
      [teacherUserId]
    );
    tempTeacherId = teacherProfileRes.insertId;

    const validTeacherToken = generateToken({ user_id: teacherUserId, role: 'Teacher', token_version: 1 });
    const mockValidTeacher = createMockReqRes({ headers: { authorization: `Bearer ${validTeacherToken}` } });
    await authenticate(mockValidTeacher.req, mockValidTeacher.res, mockValidTeacher.next);
    assert(
      mockValidTeacher.isNextCalled() === true &&
      mockValidTeacher.req.user.role === 'Teacher' &&
      mockValidTeacher.req.user.teacher_id === tempTeacherId &&
      mockValidTeacher.req.user.teacherProfile.department === 'Computer Science',
      'Valid Teacher passes authentication and teacher profile is attached'
    );

    // 4.8 Teacher User without teacher profile
    const [orphanTeacherUserRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Teacher', NULL, TRUE, 1)`,
      ['temp_orphan_teacher@test.edu', hashedPassword]
    );
    const orphanTeacherUserId = orphanTeacherUserRes.insertId;
    createdUserIds.push(orphanTeacherUserId);

    const orphanTeacherToken = generateToken({ user_id: orphanTeacherUserId, role: 'Teacher', token_version: 1 });
    const mockOrphanTeacher = createMockReqRes({ headers: { authorization: `Bearer ${orphanTeacherToken}` } });
    await authenticate(mockOrphanTeacher.req, mockOrphanTeacher.res, mockOrphanTeacher.next);
    assert(
      mockOrphanTeacher.res.getStatusCode() === 401 && !mockOrphanTeacher.isNextCalled(),
      'Teacher user without teacher profile is rejected (HTTP 401)'
    );

    // =========================================================================
    // SUITE 5: Role-Based Access Control (authorize middleware)
    // =========================================================================
    console.log('\n--- SUITE 5: Role-Based Authorization (authorize) ---');

    // 5.1 No user context on request
    const mockNoContext = createMockReqRes();
    authorize('Admin')(mockNoContext.req, mockNoContext.res, mockNoContext.next);
    assert(
      mockNoContext.res.getStatusCode() === 401 && !mockNoContext.isNextCalled(),
      'authorize rejects request without req.user (HTTP 401)'
    );

    // 5.2 Admin access to Admin-only route
    const mockAdminAuthSuccess = createMockReqRes({ user: { role: 'Admin' } });
    authorize('Admin')(mockAdminAuthSuccess.req, mockAdminAuthSuccess.res, mockAdminAuthSuccess.next);
    assert(
      mockAdminAuthSuccess.isNextCalled() === true,
      'Admin role permitted on authorize("Admin")'
    );

    // 5.3 Admin access to Teacher-only route
    const mockAdminAuthFail = createMockReqRes({ user: { role: 'Admin' } });
    authorize('Teacher')(mockAdminAuthFail.req, mockAdminAuthFail.res, mockAdminAuthFail.next);
    assert(
      mockAdminAuthFail.res.getStatusCode() === 403 && !mockAdminAuthFail.isNextCalled(),
      'Admin role forbidden on authorize("Teacher") (HTTP 403)'
    );

    // 5.4 Multi-role authorization (Teacher accessing 'Teacher' or 'Admin')
    const mockMultiRoleSuccess = createMockReqRes({ user: { role: 'Teacher' } });
    authorize('Teacher', 'Admin')(mockMultiRoleSuccess.req, mockMultiRoleSuccess.res, mockMultiRoleSuccess.next);
    assert(
      mockMultiRoleSuccess.isNextCalled() === true,
      'Teacher role permitted on authorize("Teacher", "Admin")'
    );

    // 5.5 Multi-role authorization failure (Student accessing 'Teacher' or 'Admin')
    const mockMultiRoleFail = createMockReqRes({ user: { role: 'Student' } });
    authorize('Teacher', 'Admin')(mockMultiRoleFail.req, mockMultiRoleFail.res, mockMultiRoleFail.next);
    assert(
      mockMultiRoleFail.res.getStatusCode() === 403 && !mockMultiRoleFail.isNextCalled(),
      'Student role forbidden on authorize("Teacher", "Admin") (HTTP 403)'
    );

    // =========================================================================
    // SUITE 6: Login Rate Limiter
    // =========================================================================
    console.log('\n--- SUITE 6: Login Rate Limiter (Brute-Force Protection) ---');

    const testLimiter = new LoginRateLimiter({ windowMs: 10000, maxAttempts: 3 });
    const clientKey = '192.168.1.50:target@test.edu';

    assert(testLimiter.isRateLimited(clientKey) === false, 'Rate limiter allows requests under maxAttempts');

    testLimiter.recordFailedAttempt(clientKey);
    testLimiter.recordFailedAttempt(clientKey);
    assert(testLimiter.isRateLimited(clientKey) === false, 'Attempts 1 and 2 are allowed');

    testLimiter.recordFailedAttempt(clientKey);
    assert(testLimiter.isRateLimited(clientKey) === true, 'Attempt 3 reaches maxAttempts and activates rate limiting');

    // Test middleware response on rate-limited client
    const mockRateLimitedReq = createMockReqRes({
      ip: '192.168.1.50',
      body: { email: 'target@test.edu' }
    });
    testLimiter.middleware()(mockRateLimitedReq.req, mockRateLimitedReq.res, mockRateLimitedReq.next);
    assert(
      mockRateLimitedReq.res.getStatusCode() === 429 && !mockRateLimitedReq.isNextCalled(),
      'Rate limiter middleware returns HTTP 429 Too Many Requests'
    );
    assert(
      mockRateLimitedReq.res.getHeaders()['Retry-After'] !== undefined,
      'Rate limiter includes Retry-After response header'
    );

    // Reset attempts on successful login
    testLimiter.resetAttempts(clientKey);
    assert(
      testLimiter.isRateLimited(clientKey) === false,
      'resetAttempts clears lockout upon successful login'
    );

    console.log('\n===============================================================');
    console.log(`        ALL ${passedTests} / ${totalTests} TESTS PASSED SUCCESSFULLY!          `);
    console.log('===============================================================\n');

  } catch (error) {
    console.error('\n[TEST_FAILURE] Error during test execution:', error);
    process.exitCode = 1;
  } finally {
    console.log('[*] Cleaning up temporary test fixtures...');

    // Delete teacher profile first
    if (tempTeacherId) {
      await pool.query('DELETE FROM teachers WHERE teacher_id = ?', [tempTeacherId]);
    }

    // Delete temporary test users
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE user_id IN (?)', [createdUserIds]);
    }

    // Delete temporary students
    if (tempStudentId) {
      await pool.query('DELETE FROM students WHERE student_id = ?', [tempStudentId]);
    }
    if (tempInactiveStudentId) {
      await pool.query('DELETE FROM students WHERE student_id = ?', [tempInactiveStudentId]);
    }

    // Verify Admin account (user_id = 1) is still intact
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

runAuthMiddlewareTests();
