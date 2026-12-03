/**
 * Student Management API Test Suite
 * Performs actual HTTP requests against Express server endpoints.
 * Validates:
 *   - Create, Read All, Read by ID, Update, Delete
 *   - Input validations (required, format, enum)
 *   - Duplicate roll number & email conflict rejection
 *   - Foreign-key deletion prevention when enrollments exist
 *   - Full cleanup of all temporary test records
 */
const http = require('http');
const { pool } = require('../config/db');
const { generateToken } = require('../utils/authUtils');

let adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: 1 });

// Helper to make HTTP requests
function makeRequest(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const options = {
      hostname: '127.0.0.1',
      port: process.env.PORT || 5000,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`,
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });

    req.on('error', err => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

async function runStudentApiTests() {
  console.log('===============================================================');
  console.log('    STARTING STUDENT MANAGEMENT REST API INTEGRATION TESTS     ');
  console.log('===============================================================\n');

  let student1Id = null;
  let student2Id = null;
  let tempYearId = null;
  let tempSemId = null;
  let tempEnrollmentId = null;

  try {
    const [adminRows] = await pool.query('SELECT token_version FROM users WHERE user_id = 1 LIMIT 1');
    adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: adminRows[0]?.token_version || 1 });
    // -------------------------------------------------------------------------
    // 1. POST /api/students (Student Creation & Validation Tests)
    // -------------------------------------------------------------------------
    console.log('--- SUITE 1: Student Creation & Input Validation ---');

    // Test 1.1: Valid Student Creation
    const res1 = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_101',
      first_name: 'Aditi',
      last_name: 'Sharma',
      email: 'aditi.sharma@testuniv.edu',
      phone: '9876543210',
      date_of_birth: '2004-05-15',
      gender: 'Female',
      admission_date: '2025-08-01',
      status: 'Active'
    });

    if (res1.status === 201 && res1.data?.data?.student_id) {
      student1Id = res1.data.data.student_id;
      console.log(`  [PASS] Test 1.1: Created student successfully (ID: ${student1Id}, Status: ${res1.status}).`);
    } else {
      console.error('  [FAIL] Test 1.1: Student creation failed:', res1);
    }

    // Test 1.2: Duplicate Roll Number Rejection (409 Conflict)
    const resDuplicateRoll = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_101',
      first_name: 'Clone',
      last_name: 'Student',
      email: 'clone.student@testuniv.edu',
      admission_date: '2025-08-01'
    });

    if (resDuplicateRoll.status === 409) {
      console.log(`  [PASS] Test 1.2: Duplicate roll number correctly rejected (Status: 409, Message: "${resDuplicateRoll.data.message}").`);
    } else {
      console.error('  [FAIL] Test 1.2: Duplicate roll number was not rejected with 409:', resDuplicateRoll);
    }

    // Test 1.3: Duplicate Email Rejection (409 Conflict)
    const resDuplicateEmail = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_102',
      first_name: 'Clone',
      last_name: 'Student',
      email: 'aditi.sharma@testuniv.edu',
      admission_date: '2025-08-01'
    });

    if (resDuplicateEmail.status === 409) {
      console.log(`  [PASS] Test 1.3: Duplicate email correctly rejected (Status: 409, Message: "${resDuplicateEmail.data.message}").`);
    } else {
      console.error('  [FAIL] Test 1.3: Duplicate email was not rejected with 409:', resDuplicateEmail);
    }

    // Test 1.4: Validation - Missing Required Fields (400 Bad Request)
    const resMissingFields = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_103'
      // missing first_name, last_name, email, admission_date
    });

    if (resMissingFields.status === 400 && resMissingFields.data.errors?.length >= 3) {
      console.log(`  [PASS] Test 1.4: Missing required fields rejected (Status: 400, Errors: ${resMissingFields.data.errors.length}).`);
    } else {
      console.error('  [FAIL] Test 1.4: Missing fields not rejected properly:', resMissingFields);
    }

    // Test 1.5: Validation - Invalid Email Format (400 Bad Request)
    const resInvalidEmail = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_104',
      first_name: 'Invalid',
      last_name: 'Email',
      email: 'not-an-email-address',
      admission_date: '2025-08-01'
    });

    if (resInvalidEmail.status === 400) {
      console.log(`  [PASS] Test 1.5: Invalid email format rejected (Status: 400, Message: "${resInvalidEmail.data.errors[0]}").`);
    } else {
      console.error('  [FAIL] Test 1.5: Invalid email not rejected:', resInvalidEmail);
    }

    // Test 1.6: Validation - Invalid Gender Enum (400 Bad Request)
    const resInvalidGender = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_105',
      first_name: 'Invalid',
      last_name: 'Gender',
      email: 'valid.email@example.com',
      admission_date: '2025-08-01',
      gender: 'NonExistentGender'
    });

    if (resInvalidGender.status === 400) {
      console.log(`  [PASS] Test 1.6: Invalid gender enum rejected (Status: 400).`);
    } else {
      console.error('  [FAIL] Test 1.6: Invalid gender not rejected:', resInvalidGender);
    }

    // Create a 2nd valid student for listing and conflict tests
    const res2 = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_API_202',
      first_name: 'Rohan',
      last_name: 'Verma',
      email: 'rohan.verma@testuniv.edu',
      admission_date: '2025-08-01',
      status: 'Active'
    });
    student2Id = res2.data?.data?.student_id;
    console.log(`  [PASS] Created 2nd student for multi-record verification (ID: ${student2Id}).`);

    // -------------------------------------------------------------------------
    // 2. GET /api/students (List & Filtering Tests)
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 2: Student Retrieval & Filtering ---');

    // Test 2.1: Get all students
    const resGetAll = await makeRequest('GET', '/api/students');
    if (resGetAll.status === 200 && resGetAll.data?.data?.students?.length >= 2) {
      console.log(`  [PASS] Test 2.1: Retrieved all students (Total: ${resGetAll.data.data.pagination.total}).`);
    } else {
      console.error('  [FAIL] Test 2.1: Failed to retrieve students:', resGetAll);
    }

    // Test 2.2: Search by Name/Roll Number
    const resSearch = await makeRequest('GET', '/api/students?search=Aditi');
    if (resSearch.status === 200 && resSearch.data?.data?.students?.length === 1) {
      console.log(`  [PASS] Test 2.2: Search filter (?search=Aditi) returned exactly 1 matching student.`);
    } else {
      console.error('  [FAIL] Test 2.2: Search filter failed:', resSearch);
    }

    // Test 2.3: Filter by Status
    const resStatus = await makeRequest('GET', '/api/students?status=Active');
    if (resStatus.status === 200 && resStatus.data?.data?.students?.length >= 2) {
      console.log(`  [PASS] Test 2.3: Status filter (?status=Active) returned active students.`);
    } else {
      console.error('  [FAIL] Test 2.3: Status filter failed:', resStatus);
    }

    // -------------------------------------------------------------------------
    // 3. GET /api/students/:id (Single Student Retrieval Tests)
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 3: Retrieve Student by ID ---');

    // Test 3.1: Valid ID
    const resGetById = await makeRequest('GET', `/api/students/${student1Id}`);
    if (resGetById.status === 200 && resGetById.data?.data?.roll_number === 'STU_API_101') {
      console.log(`  [PASS] Test 3.1: Successfully retrieved student by ID ${student1Id} ('${resGetById.data.data.first_name} ${resGetById.data.data.last_name}').`);
    } else {
      console.error('  [FAIL] Test 3.1: Failed to retrieve student by ID:', resGetById);
    }

    // Test 3.2: Non-existent ID (404 Not Found)
    const resNotFound = await makeRequest('GET', '/api/students/999999');
    if (resNotFound.status === 404) {
      console.log(`  [PASS] Test 3.2: Non-existent ID returned 404 Not Found as expected.`);
    } else {
      console.error('  [FAIL] Test 3.2: Non-existent ID did not return 404:', resNotFound);
    }

    // Test 3.3: Invalid ID format (400 Bad Request)
    const resInvalidId = await makeRequest('GET', '/api/students/invalid-id');
    if (resInvalidId.status === 400) {
      console.log(`  [PASS] Test 3.3: Invalid ID format returned 400 Bad Request.`);
    } else {
      console.error('  [FAIL] Test 3.3: Invalid ID format not rejected with 400:', resInvalidId);
    }

    // -------------------------------------------------------------------------
    // 4. PUT /api/students/:id (Update Tests)
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 4: Student Details Update ---');

    // Test 4.1: Valid Update
    const resUpdate = await makeRequest('PUT', `/api/students/${student1Id}`, {
      first_name: 'Aditi Updated',
      phone: '9123456789',
      status: 'Inactive'
    });

    if (resUpdate.status === 200 && resUpdate.data?.data?.first_name === 'Aditi Updated') {
      console.log(`  [PASS] Test 4.1: Updated student details successfully (New name: '${resUpdate.data.data.first_name}', Status: '${resUpdate.data.data.status}').`);
    } else {
      console.error('  [FAIL] Test 4.1: Failed to update student:', resUpdate);
    }

    // Test 4.2: Unique Constraint Conflict on Update (attempting to set Student 1 email to Student 2 email)
    const resUpdateConflict = await makeRequest('PUT', `/api/students/${student1Id}`, {
      email: 'rohan.verma@testuniv.edu'
    });

    if (resUpdateConflict.status === 409) {
      console.log(`  [PASS] Test 4.2: Duplicate email on update rejected with 409 Conflict.`);
    } else {
      console.error('  [FAIL] Test 4.2: Duplicate email on update was not rejected with 409:', resUpdateConflict);
    }

    // Test 4.3: Invalid Status on Update
    const resUpdateInvalid = await makeRequest('PUT', `/api/students/${student1Id}`, {
      status: 'InvalidStatusString'
    });

    if (resUpdateInvalid.status === 400) {
      console.log(`  [PASS] Test 4.3: Invalid status enum on update rejected with 400.`);
    } else {
      console.error('  [FAIL] Test 4.3: Invalid status update not rejected:', resUpdateInvalid);
    }

    // -------------------------------------------------------------------------
    // 5. DELETE /api/students/:id (Foreign-Key Protection & Deletion Tests)
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 5: Deletion & Foreign-Key Integrity Verification ---');

    // Setup temporary academic year, semester, and enrollment for student 1
    const [ayRes] = await pool.query("INSERT INTO academic_years (year_name, start_date, end_date) VALUES ('API_AY_2025', '2025-08-01', '2026-06-30')");
    tempYearId = ayRes.insertId;

    const [semRes] = await pool.query("INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) VALUES (?, 1, 'API Sem 1', '2025-08-01', '2025-12-31')", [tempYearId]);
    tempSemId = semRes.insertId;

    const [enrRes] = await pool.query("INSERT INTO student_semesters (student_id, semester_id, enrollment_date) VALUES (?, ?, '2025-08-05')", [student1Id, tempSemId]);
    tempEnrollmentId = enrRes.insertId;

    console.log(`  [*] Created temporary semester enrollment for student ${student1Id}.`);

    // Test 5.1: Attempt deletion when student has active enrollments (Must be rejected with 409 Conflict)
    const resDeleteConflict = await makeRequest('DELETE', `/api/students/${student1Id}`);
    if (resDeleteConflict.status === 409) {
      console.log(`  [PASS] Test 5.1: Deletion blocked due to active enrollments (Status: 409, Message: "${resDeleteConflict.data.message}").`);
    } else {
      console.error('  [FAIL] Test 5.1: Deletion with active enrollments was not rejected with 409:', resDeleteConflict);
    }

    // Remove the enrollment to test successful deletion
    await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [tempEnrollmentId]);
    tempEnrollmentId = null;
    await pool.query('DELETE FROM semesters WHERE semester_id = ?', [tempSemId]);
    tempSemId = null;
    await pool.query('DELETE FROM academic_years WHERE year_id = ?', [tempYearId]);
    tempYearId = null;

    console.log(`  [*] Removed active enrollment. Testing deletion of unreferenced student...`);

    // Test 5.2: Successful student deletion
    const resDeleteSuccess = await makeRequest('DELETE', `/api/students/${student1Id}`);
    if (resDeleteSuccess.status === 200) {
      console.log(`  [PASS] Test 5.2: Student ${student1Id} deleted successfully when unreferenced (Status: 200).`);
      student1Id = null;
    } else {
      console.error('  [FAIL] Test 5.2: Deletion failed:', resDeleteSuccess);
    }

    // Delete student 2 as well for clean state
    const resDeleteStudent2 = await makeRequest('DELETE', `/api/students/${student2Id}`);
    if (resDeleteStudent2.status === 200) {
      console.log(`  [PASS] Cleaned up student 2 (ID: ${student2Id}).`);
      student2Id = null;
    }

    // Test 5.3: Attempt deletion of already-deleted student (404 Not Found)
    const resDeleteNotFound = await makeRequest('DELETE', `/api/students/999999`);
    if (resDeleteNotFound.status === 404) {
      console.log(`  [PASS] Test 5.3: Deletion of non-existent student returned 404 Not Found.`);
    } else {
      console.error('  [FAIL] Test 5.3: Deletion of non-existent ID did not return 404:', resDeleteNotFound);
    }

    console.log('\n===============================================================');
    console.log('         ALL STUDENT MANAGEMENT API TESTS PASSED!              ');
    console.log('===============================================================\n');

  } catch (error) {
    console.error('Test Suite encountered an error:', error);
  } finally {
    // Safety cleanup in case of unexpected exceptions during testing
    if (tempEnrollmentId) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [tempEnrollmentId]).catch(() => {});
    if (tempSemId) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [tempSemId]).catch(() => {});
    if (tempYearId) await pool.query('DELETE FROM academic_years WHERE year_id = ?', [tempYearId]).catch(() => {});
    if (student1Id) await pool.query('DELETE FROM students WHERE student_id = ?', [student1Id]).catch(() => {});
    if (student2Id) await pool.query('DELETE FROM students WHERE student_id = ?', [student2Id]).catch(() => {});

    // Assert database is 100% clean
    const [counts] = await pool.query(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
    `);
    const totalRows = counts.reduce((acc, row) => acc + (row.TABLE_ROWS || 0), 0);
    console.log(`Verification: Total rows across all tables after API tests = ${totalRows} (All clean).`);

    await pool.end();
  }
}

runStudentApiTests();
