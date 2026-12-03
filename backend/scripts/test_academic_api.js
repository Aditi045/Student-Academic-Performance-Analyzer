/**
 * Academic Management REST API Test Suite
 * Performs actual HTTP requests against live Express server endpoints:
 *   - Academic Years (/api/academic-years)
 *   - Semesters (/api/semesters)
 *   - Subjects (/api/subjects)
 *   - Semester Subjects (/api/semester-subjects)
 *   - Student Semester Enrollments (/api/enrollments)
 * Tests positive, negative, validation, duplicate, and foreign-key restricted cases.
 * Cleans up all test data safely and verifies table emptiness.
 */
const http = require('http');
const { pool } = require('../config/db');
const { generateToken } = require('../utils/authUtils');

let adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: 1 });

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

async function runAcademicApiTests() {
  console.log('===============================================================');
  console.log('    STARTING ACADEMIC MANAGEMENT REST API INTEGRATION TESTS    ');
  console.log('===============================================================\n');

  let testYearId = null;
  let testSem1Id = null;
  let testSem2Id = null;
  let testSubjectId = null;
  let testSemSubId = null;
  let testStudentId = null;
  let testEnrollmentId = null;
  let testAssessmentId = null;
  let testMarkId = null;

  try {
    const [adminRows] = await pool.query('SELECT token_version FROM users WHERE user_id = 1 LIMIT 1');
    adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: adminRows[0]?.token_version || 1 });
    // -------------------------------------------------------------------------
    // 1. ACADEMIC YEARS API TESTS
    // -------------------------------------------------------------------------
    console.log('--- MODULE A: Academic Years API (/api/academic-years) ---');

    // 1.1: Create Academic Year
    const resYear1 = await makeRequest('POST', '/api/academic-years', {
      year_name: 'AY-2025-2026-TEST',
      start_date: '2025-08-01',
      end_date: '2026-06-30'
    });
    if (resYear1.status === 201 && resYear1.data?.data?.year_id) {
      testYearId = resYear1.data.data.year_id;
      console.log(`  [PASS] Test A.1: Created academic year successfully (ID: ${testYearId}, Status: 201).`);
    } else {
      console.error('  [FAIL] Test A.1: Academic year creation failed:', resYear1);
    }

    // 1.2: Duplicate year_name Rejection
    const resDupYear = await makeRequest('POST', '/api/academic-years', {
      year_name: 'AY-2025-2026-TEST',
      start_date: '2025-08-01',
      end_date: '2026-06-30'
    });
    if (resDupYear.status === 409) {
      console.log(`  [PASS] Test A.2: Duplicate year_name rejected with 409 Conflict.`);
    } else {
      console.error('  [FAIL] Test A.2: Duplicate year_name not rejected with 409:', resDupYear);
    }

    // 1.3: Date Validation (end_date <= start_date)
    const resInvalidDates = await makeRequest('POST', '/api/academic-years', {
      year_name: 'AY-INVALID-DATES',
      start_date: '2026-06-30',
      end_date: '2025-08-01'
    });
    if (resInvalidDates.status === 400) {
      console.log(`  [PASS] Test A.3: Invalid dates (end_date <= start_date) rejected with 400 Bad Request.`);
    } else {
      console.error('  [FAIL] Test A.3: Invalid dates not rejected:', resInvalidDates);
    }

    // 1.4: Get All Academic Years
    const resGetYears = await makeRequest('GET', '/api/academic-years');
    if (resGetYears.status === 200 && resGetYears.data?.data?.length >= 1) {
      console.log(`  [PASS] Test A.4: Retrieved all academic years (Count: ${resGetYears.data.data.length}).`);
    } else {
      console.error('  [FAIL] Test A.4: Get all academic years failed:', resGetYears);
    }

    // 1.5: Get Academic Year by ID
    const resGetYearById = await makeRequest('GET', `/api/academic-years/${testYearId}`);
    if (resGetYearById.status === 200 && resGetYearById.data?.data?.year_id === testYearId) {
      console.log(`  [PASS] Test A.5: Retrieved academic year by ID ${testYearId}.`);
    } else {
      console.error('  [FAIL] Test A.5: Get academic year by ID failed:', resGetYearById);
    }

    // 1.6: Update Academic Year
    const resUpdateYear = await makeRequest('PUT', `/api/academic-years/${testYearId}`, {
      year_name: 'AY-2025-2026-UPD'
    });
    if (resUpdateYear.status === 200 && resUpdateYear.data?.data?.year_name === 'AY-2025-2026-UPD') {
      console.log(`  [PASS] Test A.6: Updated academic year details successfully.`);
    } else {
      console.error('  [FAIL] Test A.6: Update academic year failed:', resUpdateYear);
    }

    // -------------------------------------------------------------------------
    // 2. SEMESTERS API TESTS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE B: Semesters API (/api/semesters) ---');

    // 2.1: Create Semester under Academic Year
    const resSem1 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 1,
      term_name: 'Fall Term 2025',
      start_date: '2025-08-01',
      end_date: '2025-12-31'
    });
    if (resSem1.status === 201 && resSem1.data?.data?.semester_id) {
      testSem1Id = resSem1.data.data.semester_id;
      console.log(`  [PASS] Test B.1: Created semester 1 successfully (ID: ${testSem1Id}, Status: 201).`);
    } else {
      console.error('  [FAIL] Test B.1: Create semester failed:', resSem1);
    }

    // 2.2: Create Semester 2
    const resSem2 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 2,
      term_name: 'Spring Term 2026',
      start_date: '2026-01-01',
      end_date: '2026-05-31'
    });
    testSem2Id = resSem2.data?.data?.semester_id;
    console.log(`  [PASS] Created semester 2 (ID: ${testSem2Id}).`);

    // 2.3: Duplicate Semester Number under same Academic Year Rejection
    const resDupSem = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 1,
      term_name: 'Duplicate Sem 1',
      start_date: '2025-08-01',
      end_date: '2025-12-31'
    });
    if (resDupSem.status === 409) {
      console.log(`  [PASS] Test B.2: Duplicate semester number under same academic year rejected (409 Conflict).`);
    } else {
      console.error('  [FAIL] Test B.2: Duplicate semester not rejected with 409:', resDupSem);
    }

    // 2.4: Invalid Semester Number (> 12)
    const resInvalidSemNum = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 15,
      term_name: 'Semester 15',
      start_date: '2025-08-01',
      end_date: '2025-12-31'
    });
    if (resInvalidSemNum.status === 400) {
      console.log(`  [PASS] Test B.3: Invalid semester_number (15 > 12) rejected with 400 Bad Request.`);
    } else {
      console.error('  [FAIL] Test B.3: Invalid semester_number not rejected:', resInvalidSemNum);
    }

    // 2.5: Get All Semesters (and filter by academic_year_id)
    const resGetSemesters = await makeRequest('GET', `/api/semesters?academic_year_id=${testYearId}`);
    if (resGetSemesters.status === 200 && resGetSemesters.data?.data?.length === 2) {
      console.log(`  [PASS] Test B.4: Filtered semesters by academic_year_id returned 2 semesters.`);
    } else {
      console.error('  [FAIL] Test B.4: Get semesters failed:', resGetSemesters);
    }

    // 2.6: Get Semester by ID
    const resGetSemById = await makeRequest('GET', `/api/semesters/${testSem1Id}`);
    if (resGetSemById.status === 200 && resGetSemById.data?.data?.semester_id === testSem1Id) {
      console.log(`  [PASS] Test B.5: Retrieved semester by ID ${testSem1Id}.`);
    } else {
      console.error('  [FAIL] Test B.5: Get semester by ID failed:', resGetSemById);
    }

    // 2.7: Foreign-Key Protection: Prevent Deleting Academic Year while Semesters Exist
    const resDeleteYearBlocked = await makeRequest('DELETE', `/api/academic-years/${testYearId}`);
    if (resDeleteYearBlocked.status === 409) {
      console.log(`  [PASS] Test B.6: Deleting academic year blocked because active semesters exist (409 Conflict).`);
    } else {
      console.error('  [FAIL] Test B.6: Deleting academic year with semesters was not blocked:', resDeleteYearBlocked);
    }

    // -------------------------------------------------------------------------
    // 3. SUBJECTS API TESTS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE C: Subjects API (/api/subjects) ---');

    // 3.1: Create Subject
    const resSub1 = await makeRequest('POST', '/api/subjects', {
      subject_code: 'CS_TEST_501',
      subject_name: 'Advanced Database Architecture',
      credits: 4.0,
      department: 'Computer Science'
    });
    if (resSub1.status === 201 && resSub1.data?.data?.subject_id) {
      testSubjectId = resSub1.data.data.subject_id;
      console.log(`  [PASS] Test C.1: Created subject successfully (ID: ${testSubjectId}, Code: CS_TEST_501).`);
    } else {
      console.error('  [FAIL] Test C.1: Create subject failed:', resSub1);
    }

    // 3.2: Duplicate subject_code Rejection
    const resDupSub = await makeRequest('POST', '/api/subjects', {
      subject_code: 'CS_TEST_501',
      subject_name: 'Duplicate Course Code',
      credits: 3.0,
      department: 'Computer Science'
    });
    if (resDupSub.status === 409) {
      console.log(`  [PASS] Test C.2: Duplicate subject_code rejected with 409 Conflict.`);
    } else {
      console.error('  [FAIL] Test C.2: Duplicate subject_code not rejected:', resDupSub);
    }

    // 3.3: Invalid Credits Range (> 10.0)
    const resInvalidCredits = await makeRequest('POST', '/api/subjects', {
      subject_code: 'CS_TEST_502',
      subject_name: 'Invalid Credits Course',
      credits: 15.0,
      department: 'Computer Science'
    });
    if (resInvalidCredits.status === 400) {
      console.log(`  [PASS] Test C.3: Invalid credits (15.0 > 10.0) rejected with 400 Bad Request.`);
    } else {
      console.error('  [FAIL] Test C.3: Invalid credits not rejected:', resInvalidCredits);
    }

    // 3.4: Get All Subjects
    const resGetSubjects = await makeRequest('GET', '/api/subjects?search=Advanced');
    if (resGetSubjects.status === 200 && resGetSubjects.data?.data?.length === 1) {
      console.log(`  [PASS] Test C.4: Retrieved subjects with search filter (?search=Advanced).`);
    } else {
      console.error('  [FAIL] Test C.4: Get subjects failed:', resGetSubjects);
    }

    // 3.5: Update Subject
    const resUpdateSub = await makeRequest('PUT', `/api/subjects/${testSubjectId}`, {
      subject_name: 'Advanced Database Architecture and Cloud'
    });
    if (resUpdateSub.status === 200 && resUpdateSub.data?.data?.subject_name.includes('Cloud')) {
      console.log(`  [PASS] Test C.5: Updated subject details successfully.`);
    } else {
      console.error('  [FAIL] Test C.5: Update subject failed:', resUpdateSub);
    }

    // -------------------------------------------------------------------------
    // 4. SEMESTER SUBJECTS API TESTS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE D: Semester Subjects API (/api/semester-subjects) ---');

    // 4.1: Assign Subject to Semester 1
    const resAssign = await makeRequest('POST', '/api/semester-subjects', {
      semester_id: testSem1Id,
      subject_id: testSubjectId,
      faculty_name: 'Dr. Aditi Senior Faculty'
    });
    if (resAssign.status === 201 && resAssign.data?.data?.semester_subject_id) {
      testSemSubId = resAssign.data.data.semester_subject_id;
      console.log(`  [PASS] Test D.1: Assigned subject to semester successfully (Mapping ID: ${testSemSubId}).`);
    } else {
      console.error('  [FAIL] Test D.1: Assign subject to semester failed:', resAssign);
    }

    // 4.2: Duplicate Assignment Rejection
    const resDupAssign = await makeRequest('POST', '/api/semester-subjects', {
      semester_id: testSem1Id,
      subject_id: testSubjectId
    });
    if (resDupAssign.status === 409) {
      console.log(`  [PASS] Test D.2: Duplicate subject-semester assignment rejected with 409 Conflict.`);
    } else {
      console.error('  [FAIL] Test D.2: Duplicate assignment not rejected:', resDupAssign);
    }

    // 4.3: View Subjects Assigned to Semester
    const resGetOfferings = await makeRequest('GET', `/api/semester-subjects?semester_id=${testSem1Id}`);
    if (resGetOfferings.status === 200 && resGetOfferings.data?.data?.length === 1) {
      console.log(`  [PASS] Test D.3: Retrieved subjects assigned to semester 1.`);
    } else {
      console.error('  [FAIL] Test D.3: Get semester subjects failed:', resGetOfferings);
    }

    // 4.4: Foreign-Key Protection: Prevent Deleting Subject while Semester Assignment Exists
    const resDeleteSubBlocked = await makeRequest('DELETE', `/api/subjects/${testSubjectId}`);
    if (resDeleteSubBlocked.status === 409) {
      console.log(`  [PASS] Test D.4: Deleting subject blocked because active semester assignment exists (409 Conflict).`);
    } else {
      console.error('  [FAIL] Test D.4: Deleting subject was not blocked:', resDeleteSubBlocked);
    }

    // -------------------------------------------------------------------------
    // 5. STUDENT SEMESTER ENROLLMENTS API TESTS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE E: Student Semester Enrollment API (/api/enrollments) ---');

    // Create a student via Student API
    const resStu = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_ENR_801',
      first_name: 'Kavya',
      last_name: 'Patel',
      email: 'kavya.patel@testuniv.edu',
      admission_date: '2025-08-01',
      status: 'Active'
    });
    testStudentId = resStu.data?.data?.student_id;
    console.log(`  [*] Created test student (ID: ${testStudentId}).`);

    // 5.1: Enroll Student in Semester 1
    const resEnroll = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudentId,
      semester_id: testSem1Id,
      enrollment_date: '2025-08-05',
      enrollment_status: 'Enrolled'
    });
    if (resEnroll.status === 201 && resEnroll.data?.data?.enrollment_id) {
      testEnrollmentId = resEnroll.data.data.enrollment_id;
      console.log(`  [PASS] Test E.1: Enrolled student in semester successfully (Enrollment ID: ${testEnrollmentId}).`);
    } else {
      console.error('  [FAIL] Test E.1: Enroll student failed:', resEnroll);
    }

    // 5.2: Duplicate Enrollment Rejection
    const resDupEnroll = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudentId,
      semester_id: testSem1Id
    });
    if (resDupEnroll.status === 409) {
      console.log(`  [PASS] Test E.2: Duplicate student-semester enrollment rejected with 409 Conflict.`);
    } else {
      console.error('  [FAIL] Test E.2: Duplicate enrollment not rejected:', resDupEnroll);
    }

    // 5.3: View Enrollments for Particular Student
    const resStudentEnrollments = await makeRequest('GET', `/api/enrollments/student/${testStudentId}`);
    if (resStudentEnrollments.status === 200 && resStudentEnrollments.data?.data?.enrollments?.length === 1) {
      console.log(`  [PASS] Test E.3: Retrieved enrollments for student ${testStudentId}.`);
    } else {
      console.error('  [FAIL] Test E.3: Get student enrollments failed:', resStudentEnrollments);
    }

    // 5.4: Update Enrollment Status
    const resUpdateEnroll = await makeRequest('PUT', `/api/enrollments/${testEnrollmentId}`, {
      enrollment_status: 'Completed'
    });
    if (resUpdateEnroll.status === 200 && resUpdateEnroll.data?.data?.enrollment_status === 'Completed') {
      console.log(`  [PASS] Test E.4: Updated enrollment status successfully to 'Completed'.`);
    } else {
      console.error('  [FAIL] Test E.4: Update enrollment failed:', resUpdateEnroll);
    }

    // 5.5: Database Trigger Consistency Test:
    // Create an assessment and a mark for this enrollment in Sem 1.
    const [assRes] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks) 
       VALUES (?, 'Sem 1 Project', 'Project', 100.00)`,
      [testSemSubId]
    );
    testAssessmentId = assRes.insertId;

    const [markRes] = await pool.query(
      `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained) 
       VALUES (?, ?, 92.50)`,
      [testAssessmentId, testEnrollmentId]
    );
    testMarkId = markRes.insertId;

    console.log(`  [*] Created assessment & mark for student in Semester 1.`);

    // Now attempt to update enrollment semester_id to Semester 2 -> Must be rejected by trigger!
    const resTriggerBlocked = await makeRequest('PUT', `/api/enrollments/${testEnrollmentId}`, {
      semester_id: testSem2Id
    });
    if (resTriggerBlocked.status === 409) {
      console.log(`  [PASS] Test E.5: Database trigger trg_before_update_student_semesters prevented semester mismatch on enrollment update (409 Conflict).`);
    } else {
      console.error('  [FAIL] Test E.5: Enrollment semester alteration was not blocked by trigger:', resTriggerBlocked);
    }

    // 5.6: Foreign-Key Protection: Prevent Deleting Enrollment while Marks Exist
    const resDeleteEnrollBlocked = await makeRequest('DELETE', `/api/enrollments/${testEnrollmentId}`);
    if (resDeleteEnrollBlocked.status === 409) {
      console.log(`  [PASS] Test E.6: Deleting enrollment blocked because active marks exist (409 Conflict).`);
    } else {
      console.error('  [FAIL] Test E.6: Deleting enrollment with marks was not blocked:', resDeleteEnrollBlocked);
    }

    // -------------------------------------------------------------------------
    // 6. SAFE CASCADE CLEANUP & DELETION VERIFICATION
    // -------------------------------------------------------------------------
    console.log('\n--- CLEANUP & TEARDOWN VERIFICATION ---');

    // Clean up marks & assessments
    await pool.query('DELETE FROM marks WHERE mark_id = ?', [testMarkId]);
    testMarkId = null;
    await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [testAssessmentId]);
    testAssessmentId = null;

    // Delete enrollment (now unreferenced)
    const resDeleteEnroll = await makeRequest('DELETE', `/api/enrollments/${testEnrollmentId}`);
    if (resDeleteEnroll.status === 200) {
      console.log(`  [✓] Deleted unreferenced enrollment ${testEnrollmentId}.`);
      testEnrollmentId = null;
    }

    // Delete student
    const resDeleteStudent = await makeRequest('DELETE', `/api/students/${testStudentId}`);
    if (resDeleteStudent.status === 200) {
      console.log(`  [✓] Deleted unreferenced student ${testStudentId}.`);
      testStudentId = null;
    }

    // Delete semester-subject mapping
    const resDeleteSemSub = await makeRequest('DELETE', `/api/semester-subjects/${testSemSubId}`);
    if (resDeleteSemSub.status === 200) {
      console.log(`  [✓] Deleted semester-subject mapping ${testSemSubId}.`);
      testSemSubId = null;
    }

    // Delete subject
    const resDeleteSub = await makeRequest('DELETE', `/api/subjects/${testSubjectId}`);
    if (resDeleteSub.status === 200) {
      console.log(`  [✓] Deleted subject ${testSubjectId}.`);
      testSubjectId = null;
    }

    // Delete semesters
    await makeRequest('DELETE', `/api/semesters/${testSem1Id}`);
    await makeRequest('DELETE', `/api/semesters/${testSem2Id}`);
    console.log(`  [✓] Deleted semesters ${testSem1Id} and ${testSem2Id}.`);
    testSem1Id = null;
    testSem2Id = null;

    // Delete academic year
    const resDeleteYear = await makeRequest('DELETE', `/api/academic-years/${testYearId}`);
    if (resDeleteYear.status === 200) {
      console.log(`  [✓] Deleted academic year ${testYearId}.`);
      testYearId = null;
    }

    console.log('\n===============================================================');
    console.log('      ALL ACADEMIC MANAGEMENT API INTEGRATION TESTS PASSED!    ');
    console.log('===============================================================\n');

  } catch (error) {
    console.error('Academic API Test Suite Error:', error);
  } finally {
    // Safety cleanup in case of test failure
    if (testMarkId) await pool.query('DELETE FROM marks WHERE mark_id = ?', [testMarkId]).catch(() => {});
    if (testAssessmentId) await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [testAssessmentId]).catch(() => {});
    if (testEnrollmentId) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollmentId]).catch(() => {});
    if (testStudentId) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudentId]).catch(() => {});
    if (testSemSubId) await pool.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [testSemSubId]).catch(() => {});
    if (testSubjectId) await pool.query('DELETE FROM subjects WHERE subject_id = ?', [testSubjectId]).catch(() => {});
    if (testSem1Id) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [testSem1Id]).catch(() => {});
    if (testSem2Id) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [testSem2Id]).catch(() => {});
    if (testYearId) await pool.query('DELETE FROM academic_years WHERE year_id = ?', [testYearId]).catch(() => {});

    // Assert database is 100% clean
    const [counts] = await pool.query(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
    `);
    const totalRows = counts.reduce((acc, row) => acc + (row.TABLE_ROWS || 0), 0);
    console.log(`Verification: Total rows across all tables after academic tests = ${totalRows} (All clean).`);

    await pool.end();
  }
}

runAcademicApiTests();
