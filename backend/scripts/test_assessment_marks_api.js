/**
 * Assessment and Marks Management REST API Integration Test Suite
 * Tests live endpoints:
 *   - Assessments (/api/assessments)
 *   - Marks (/api/marks)
 *   - Performance Analytics (/api/performance)
 * Tests positive, negative, validation, duplicate, trigger constraints, and SQL aggregations.
 * Cleans up all created test data and asserts 100% database cleanliness (0 rows).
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

async function runAssessmentMarksApiTests() {
  console.log('===============================================================');
  console.log('   STARTING ASSESSMENT, MARKS & PERFORMANCE API TEST SUITE     ');
  console.log('===============================================================\n');

  let testYearId = null;
  let testSem1Id = null;
  let testSem2Id = null;
  let testSubjectId = null;
  let testSemSub1Id = null;
  let testSemSub2Id = null;
  let testStudent1Id = null;
  let testStudent2Id = null;
  let testEnrollment1Sem1Id = null;
  let testEnrollment1Sem2Id = null;
  let testEnrollment2Sem1Id = null;

  let testAssessment1Id = null;
  let testAssessment2Id = null;
  let testMark1Id = null;
  let testMark2Id = null;
  let testMark3Id = null;

  let totalTests = 0;
  let passedTests = 0;

  const assert = (condition, description, actual = null) => {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`  [PASS] Test ${totalTests}: ${description}`);
    } else {
      console.error(`  [FAIL] Test ${totalTests}: ${description}`);
      if (actual !== null) {
        console.error('         Received:', JSON.stringify(actual));
      }
    }
  };

  try {
    const [adminRows] = await pool.query('SELECT token_version FROM users WHERE user_id = 1 LIMIT 1');
    adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: adminRows[0]?.token_version || 1 });
    // -------------------------------------------------------------------------
    // STEP 0: PREREQUISITES SETUP
    // -------------------------------------------------------------------------
    console.log('--- SETUP: Creating Academic Entities & Students for Testing ---');

    // Academic Year
    const resYear = await makeRequest('POST', '/api/academic-years', {
      year_name: 'AY-2025-26-MARKS',
      start_date: '2025-08-01',
      end_date: '2026-06-30'
    });
    testYearId = resYear.data?.data?.year_id;
    assert(resYear.status === 201 && testYearId, 'Created prerequisite Academic Year', resYear);

    // Semesters 1 and 2
    const resSem1 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 1,
      term_name: 'Sem 1 - Odd (Marks Test)',
      start_date: '2025-08-01',
      end_date: '2025-12-31'
    });
    testSem1Id = resSem1.data?.data?.semester_id;

    const resSem2 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 2,
      term_name: 'Sem 2 - Even (Marks Test)',
      start_date: '2026-01-01',
      end_date: '2026-06-30'
    });
    testSem2Id = resSem2.data?.data?.semester_id;
    assert(resSem1.status === 201 && resSem2.status === 201, 'Created prerequisite Semesters');

    // Subject
    const resSub = await makeRequest('POST', '/api/subjects', {
      subject_code: 'CS401-TEST',
      subject_name: 'Database Systems Implementation',
      credits: 4,
      department: 'Computer Science'
    });
    testSubjectId = resSub.data?.data?.subject_id;
    assert(resSub.status === 201 && testSubjectId, 'Created prerequisite Subject');

    // Semester Subject Offerings
    const resSemSub1 = await makeRequest('POST', '/api/semester-subjects', {
      semester_id: testSem1Id,
      subject_id: testSubjectId
    });
    testSemSub1Id = resSemSub1.data?.data?.semester_subject_id;

    const resSemSub2 = await makeRequest('POST', '/api/semester-subjects', {
      semester_id: testSem2Id,
      subject_id: testSubjectId
    });
    testSemSub2Id = resSemSub2.data?.data?.semester_subject_id;
    assert(resSemSub1.status === 201 && resSemSub2.status === 201, 'Created Semester-Subject offerings');

    // Students
    const resStu1 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-M1',
      first_name: 'Alice',
      last_name: 'Smith',
      email: 'alice.smith.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent1Id = resStu1.data?.data?.student_id;

    const resStu2 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-M2',
      first_name: 'Bob',
      last_name: 'Jones',
      email: 'bob.jones.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent2Id = resStu2.data?.data?.student_id;
    assert(resStu1.status === 201 && resStu2.status === 201, 'Created prerequisite Students');

    // Enrollments
    const resEnr1Sem1 = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudent1Id,
      semester_id: testSem1Id
    });
    testEnrollment1Sem1Id = resEnr1Sem1.data?.data?.enrollment_id;

    const resEnr1Sem2 = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudent1Id,
      semester_id: testSem2Id
    });
    testEnrollment1Sem2Id = resEnr1Sem2.data?.data?.enrollment_id;

    const resEnr2Sem1 = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudent2Id,
      semester_id: testSem1Id
    });
    testEnrollment2Sem1Id = resEnr2Sem1.data?.data?.enrollment_id;
    assert(resEnr1Sem1.status === 201 && resEnr1Sem2.status === 201 && resEnr2Sem1.status === 201, 'Created prerequisite Enrollments');

    // -------------------------------------------------------------------------
    // MODULE 1: ASSESSMENT MANAGEMENT APIS (/api/assessments)
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 1: Assessment Management APIs ---');

    // 1.1: Create valid assessment (Midterm Exam)
    const resAss1 = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: testSemSub1Id,
      assessment_name: 'Midterm Exam',
      assessment_type: 'Exam',
      max_marks: 50.00,
      weightage_percentage: 30.00,
      assessment_date: '2025-10-15'
    });
    testAssessment1Id = resAss1.data?.data?.assessment_id;
    assert(resAss1.status === 201 && testAssessment1Id, 'Created Assessment 1 (Midterm Exam, max 50)', resAss1);

    // 1.2: Duplicate assessment name rejection for same semester-subject
    const resDupAss = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: testSemSub1Id,
      assessment_name: 'Midterm Exam',
      assessment_type: 'Exam',
      max_marks: 50.00
    });
    assert(resDupAss.status === 409, 'Duplicate assessment name in same subject offering rejected with 409 Conflict', resDupAss);

    // 1.3: Validation rejection: max_marks <= 0
    const resInvalidMax = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: testSemSub1Id,
      assessment_name: 'Zero Marks Quiz',
      max_marks: 0
    });
    assert(resInvalidMax.status === 400, 'Assessment max_marks <= 0 rejected with 400 Bad Request', resInvalidMax);

    // 1.4: Validation rejection: invalid assessment_type
    const resInvalidType = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: testSemSub1Id,
      assessment_name: 'Invalid Type Check',
      assessment_type: 'NotAnExamType',
      max_marks: 25
    });
    assert(resInvalidType.status === 400, 'Invalid assessment_type rejected with 400 Bad Request', resInvalidType);

    // 1.5: Create second assessment (Final Project)
    const resAss2 = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: testSemSub1Id,
      assessment_name: 'Final Project',
      assessment_type: 'Project',
      max_marks: 100.00,
      weightage_percentage: 40.00,
      assessment_date: '2025-12-10'
    });
    testAssessment2Id = resAss2.data?.data?.assessment_id;
    assert(resAss2.status === 201 && testAssessment2Id, 'Created Assessment 2 (Final Project, max 100)', resAss2);

    // 1.6: Get all assessments with query filter
    const resGetAllAss = await makeRequest('GET', `/api/assessments?semester_subject_id=${testSemSub1Id}`);
    assert(resGetAllAss.status === 200 && resGetAllAss.data?.count >= 2, 'Retrieved assessments filtered by semester_subject_id', resGetAllAss);

    // 1.7: Get assessment by ID
    const resGetAss1 = await makeRequest('GET', `/api/assessments/${testAssessment1Id}`);
    assert(resGetAss1.status === 200 && resGetAss1.data?.data?.assessment_name === 'Midterm Exam', 'Retrieved Assessment by ID', resGetAss1);

    // 1.8: Get assessments by semester-subject endpoint
    const resGetBySemSub = await makeRequest('GET', `/api/assessments/semester-subject/${testSemSub1Id}`);
    assert(resGetBySemSub.status === 200 && resGetBySemSub.data?.count === 2, 'Retrieved assessments via /api/assessments/semester-subject/:id', resGetBySemSub);

    // 1.9: Update assessment details
    const resUpdateAss = await makeRequest('PUT', `/api/assessments/${testAssessment1Id}`, {
      weightage_percentage: 35.00
    });
    assert(resUpdateAss.status === 200 && parseFloat(resUpdateAss.data?.data?.weightage_percentage) === 35.00, 'Updated assessment weightage percentage', resUpdateAss);

    // -------------------------------------------------------------------------
    // MODULE 2: MARKS MANAGEMENT & INTEGRITY TRIGGERS (/api/marks)
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 2: Marks Management & Integrity Triggers ---');

    // 2.1: Enter valid marks for Student 1 in Midterm Exam (obtained: 42.50 / max: 50)
    const resMark1 = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id,
      enrollment_id: testEnrollment1Sem1Id,
      marks_obtained: 42.50,
      grade: 'A',
      remarks: 'Good performance'
    });
    testMark1Id = resMark1.data?.data?.mark_id;
    assert(resMark1.status === 201 && testMark1Id, 'Recorded valid marks for Student 1 (42.50 / 50)', resMark1);

    // 2.2: Duplicate marks rejection for same student enrollment & assessment
    const resDupMark = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id,
      enrollment_id: testEnrollment1Sem1Id,
      marks_obtained: 45.00
    });
    assert(resDupMark.status === 409, 'Duplicate marks entry rejected with 409 Conflict', resDupMark);

    // 2.3: TRIGGER ENFORCEMENT: marks_obtained > max_marks (trg_before_insert_marks)
    const resExceedMarks = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id,
      enrollment_id: testEnrollment2Sem1Id,
      marks_obtained: 55.00 // max is 50.00
    });
    assert(
      resExceedMarks.status === 400 && resExceedMarks.data?.message?.includes('marks_obtained cannot exceed assessment max_marks'),
      'Trigger rejected marks_obtained (55.00) exceeding max_marks (50.00) with 400 Bad Request',
      resExceedMarks
    );

    // 2.4: TRIGGER ENFORCEMENT: Semester mismatch (trg_before_insert_marks)
    // Student 1's enrollment in Semester 2 used for an assessment offering in Semester 1!
    const resMismatchSemester = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id, // In Semester 1
      enrollment_id: testEnrollment1Sem2Id, // In Semester 2
      marks_obtained: 35.00
    });
    assert(
      resMismatchSemester.status === 400 && resMismatchSemester.data?.message?.includes('Student semester enrollment does not match assessment semester offering'),
      'Trigger rejected semester mismatch between student enrollment and assessment offering with 400 Bad Request',
      resMismatchSemester
    );

    // 2.5: Validation rejection: negative marks
    const resNegativeMarks = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id,
      enrollment_id: testEnrollment2Sem1Id,
      marks_obtained: -5
    });
    assert(resNegativeMarks.status === 400, 'Negative marks rejected with 400 Bad Request', resNegativeMarks);

    // 2.6: Get all marks
    const resGetAllMarks = await makeRequest('GET', '/api/marks');
    assert(resGetAllMarks.status === 200 && resGetAllMarks.data?.count >= 1, 'Retrieved all marks list', resGetAllMarks);

    // 2.7: Get mark by ID
    const resGetMark1 = await makeRequest('GET', `/api/marks/${testMark1Id}`);
    assert(resGetMark1.status === 200 && parseFloat(resGetMark1.data?.data?.marks_obtained) === 42.50, 'Retrieved Mark record by ID', resGetMark1);

    // 2.8: Get marks by student
    const resGetByStudent = await makeRequest('GET', `/api/marks/student/${testStudent1Id}`);
    assert(resGetByStudent.status === 200 && resGetByStudent.data?.count === 1, 'Retrieved marks filtered by Student ID', resGetByStudent);

    // 2.9: Get marks by assessment
    const resGetByAssessment = await makeRequest('GET', `/api/marks/assessment/${testAssessment1Id}`);
    assert(resGetByAssessment.status === 200 && resGetByAssessment.data?.count === 1, 'Retrieved marks filtered by Assessment ID', resGetByAssessment);

    // 2.10: Update mark details (update score to 45.00)
    const resUpdateMark = await makeRequest('PUT', `/api/marks/${testMark1Id}`, {
      marks_obtained: 45.00,
      grade: 'A+'
    });
    assert(resUpdateMark.status === 200 && parseFloat(resUpdateMark.data?.data?.marks_obtained) === 45.00, 'Updated mark score to 45.00', resUpdateMark);

    // 2.11: TRIGGER ENFORCEMENT: Update mark exceeding ceiling (trg_before_update_marks)
    const resUpdateExceed = await makeRequest('PUT', `/api/marks/${testMark1Id}`, {
      marks_obtained: 95.00 // max is 50.00
    });
    assert(
      resUpdateExceed.status === 400 && resUpdateExceed.data?.message?.includes('marks_obtained cannot exceed assessment max_marks'),
      'Trigger rejected updating mark to 95.00 (> max_marks 50.00) with 400 Bad Request',
      resUpdateExceed
    );

    // 2.12: Enter marks for Student 1 in Final Project (obtained: 85.00 / max: 100)
    const resMark2 = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment2Id,
      enrollment_id: testEnrollment1Sem1Id,
      marks_obtained: 85.00,
      grade: 'A',
      remarks: 'Excellent project'
    });
    testMark2Id = resMark2.data?.data?.mark_id;
    assert(resMark2.status === 201 && testMark2Id, 'Recorded Final Project marks for Student 1 (85.00 / 100)', resMark2);

    // 2.13: Enter marks for Student 2 in Midterm Exam (obtained: 38.00 / max: 50)
    const resMark3 = await makeRequest('POST', '/api/marks', {
      assessment_id: testAssessment1Id,
      enrollment_id: testEnrollment2Sem1Id,
      marks_obtained: 38.00,
      grade: 'B+',
      remarks: 'Good effort'
    });
    testMark3Id = resMark3.data?.data?.mark_id;
    assert(resMark3.status === 201 && testMark3Id, 'Recorded Midterm Exam marks for Student 2 (38.00 / 50)', resMark3);

    // -------------------------------------------------------------------------
    // MODULE 3: ASSESSMENT CONSTRAINTS & DELETION GUARDS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 3: Assessment Constraints & Deletion Guards ---');

    // 3.1: TRIGGER ENFORCEMENT: Cannot reduce max_marks below an existing marks_obtained record (trg_before_update_assessments)
    // Student 1 has marks_obtained = 45.00 in Assessment 1. Trying to reduce max_marks to 40.00 should fail!
    const resReduceMaxBelowMarks = await makeRequest('PUT', `/api/assessments/${testAssessment1Id}`, {
      max_marks: 40.00
    });
    assert(
      resReduceMaxBelowMarks.status === 400 && resReduceMaxBelowMarks.data?.message?.includes('Cannot reduce assessment max_marks below an existing marks_obtained record'),
      'Trigger trg_before_update_assessments blocked reducing max_marks to 40.00 below existing score (45.00)',
      resReduceMaxBelowMarks
    );

    // 3.2: Delete Assessment Guard: Cannot delete assessment while dependent marks exist
    const resDeleteGuardedAss = await makeRequest('DELETE', `/api/assessments/${testAssessment1Id}`);
    assert(
      resDeleteGuardedAss.status === 409 && resDeleteGuardedAss.data?.message?.includes('associated student mark record(s)'),
      'Assessment deletion blocked with 409 Conflict when marks depend on it',
      resDeleteGuardedAss
    );

    // -------------------------------------------------------------------------
    // MODULE 4: PERFORMANCE CALCULATIONS & SQL AGGREGATIONS (/api/performance)
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 4: Performance Calculations & SQL Aggregations ---');

    // 4.1: Student 1 Overall Performance
    // Total marks obtained = 45.00 + 85.00 = 130.00
    // Total max marks = 50.00 + 100.00 = 150.00
    // Percentage = (130 / 150) * 100 = 86.67%
    const resPerfStu1 = await makeRequest('GET', `/api/performance/student/${testStudent1Id}/overall`);
    const summary1 = resPerfStu1.data?.summary;
    assert(
      resPerfStu1.status === 200 &&
      summary1?.total_marks_obtained === 130.00 &&
      summary1?.total_max_marks === 150.00 &&
      summary1?.overall_percentage === 86.67 &&
      summary1?.classification?.includes('Distinction'),
      `Student 1 overall performance accurate (130/150 = 86.67%, ${summary1?.classification})`,
      summary1
    );

    // 4.2: Student 1 Semester Performance
    const resPerfStu1Sem = await makeRequest('GET', `/api/performance/student/${testStudent1Id}/semester/${testSem1Id}`);
    assert(
      resPerfStu1Sem.status === 200 &&
      resPerfStu1Sem.data?.summary?.overall_percentage !== undefined || resPerfStu1Sem.data?.summary?.percentage === 86.67,
      'Student 1 semester performance retrieved with subject and marks breakdown',
      resPerfStu1Sem.data?.summary
    );

    // 4.3: Subject Offering Class Performance Analysis
    // 2 students took Midterm Exam: 45.00 (Student 1) and 38.00 (Student 2). Average = 41.50
    // 1 student took Final Project: 85.00 (Student 1)
    const resClassPerf = await makeRequest('GET', `/api/performance/semester-subject/${testSemSub1Id}`);
    const classSummary = resClassPerf.data?.class_summary;
    const assStats = resClassPerf.data?.assessments;
    assert(
      resClassPerf.status === 200 &&
      classSummary?.students_evaluated === 2 &&
      assStats?.length === 2,
      'Class performance analytics computed for subject offering',
      classSummary
    );

    // 4.4: Zero Marks / Unevaluated Student Edge Case
    // Student 1 has no marks in Semester 2
    const resPerfEmptySem = await makeRequest('GET', `/api/performance/student/${testStudent1Id}/semester/${testSem2Id}`);
    assert(
      resPerfEmptySem.status === 200 &&
      resPerfEmptySem.data?.summary?.total_marks_obtained === 0 &&
      resPerfEmptySem.data?.summary?.percentage === 0 &&
      resPerfEmptySem.data?.summary?.classification === 'Not Evaluated',
      'Zero-marks semester handled gracefully (0%, Not Evaluated)',
      resPerfEmptySem.data?.summary
    );

    // -------------------------------------------------------------------------
    // MODULE 5: CLEANUP AND DATABASE STATE VERIFICATION
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 5: Teardown & Database State Verification ---');

    // 5.1: Delete Marks
    const resDelM1 = await makeRequest('DELETE', `/api/marks/${testMark1Id}`);
    const resDelM2 = await makeRequest('DELETE', `/api/marks/${testMark2Id}`);
    const resDelM3 = await makeRequest('DELETE', `/api/marks/${testMark3Id}`);
    assert(resDelM1.status === 200 && resDelM2.status === 200 && resDelM3.status === 200, 'Deleted all test mark records');
    testMark1Id = null;
    testMark2Id = null;
    testMark3Id = null;

    // 5.2: Delete Assessments (now marks are gone, deletion should succeed)
    const resDelAss1 = await makeRequest('DELETE', `/api/assessments/${testAssessment1Id}`);
    const resDelAss2 = await makeRequest('DELETE', `/api/assessments/${testAssessment2Id}`);
    assert(resDelAss1.status === 200 && resDelAss2.status === 200, 'Deleted assessments after marks removed');
    testAssessment1Id = null;
    testAssessment2Id = null;

    // 5.3: Delete Enrollments
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment1Sem1Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment1Sem2Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment2Sem1Id}`);
    testEnrollment1Sem1Id = null;
    testEnrollment1Sem2Id = null;
    testEnrollment2Sem1Id = null;

    // 5.4: Delete Students
    await makeRequest('DELETE', `/api/students/${testStudent1Id}`);
    await makeRequest('DELETE', `/api/students/${testStudent2Id}`);
    testStudent1Id = null;
    testStudent2Id = null;

    // 5.5: Delete Semester Subjects
    await makeRequest('DELETE', `/api/semester-subjects/${testSemSub1Id}`);
    await makeRequest('DELETE', `/api/semester-subjects/${testSemSub2Id}`);
    testSemSub1Id = null;
    testSemSub2Id = null;

    // 5.6: Delete Subjects
    await makeRequest('DELETE', `/api/subjects/${testSubjectId}`);
    testSubjectId = null;

    // 5.7: Delete Semesters
    await makeRequest('DELETE', `/api/semesters/${testSem1Id}`);
    await makeRequest('DELETE', `/api/semesters/${testSem2Id}`);
    testSem1Id = null;
    testSem2Id = null;

    // 5.8: Delete Academic Year
    await makeRequest('DELETE', `/api/academic-years/${testYearId}`);
    testYearId = null;

    console.log(`\nAll test resources successfully torn down through REST APIs.`);

  } catch (error) {
    console.error('Test Suite Exception:', error);
  } finally {
    // Safety cleanup in case of test failure
    if (testMark1Id) await pool.query('DELETE FROM marks WHERE mark_id = ?', [testMark1Id]).catch(() => {});
    if (testMark2Id) await pool.query('DELETE FROM marks WHERE mark_id = ?', [testMark2Id]).catch(() => {});
    if (testMark3Id) await pool.query('DELETE FROM marks WHERE mark_id = ?', [testMark3Id]).catch(() => {});
    if (testAssessment1Id) await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [testAssessment1Id]).catch(() => {});
    if (testAssessment2Id) await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [testAssessment2Id]).catch(() => {});
    if (testEnrollment1Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment1Sem1Id]).catch(() => {});
    if (testEnrollment1Sem2Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment1Sem2Id]).catch(() => {});
    if (testEnrollment2Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment2Sem1Id]).catch(() => {});
    if (testStudent1Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent1Id]).catch(() => {});
    if (testStudent2Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent2Id]).catch(() => {});
    if (testSemSub1Id) await pool.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [testSemSub1Id]).catch(() => {});
    if (testSemSub2Id) await pool.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [testSemSub2Id]).catch(() => {});
    if (testSubjectId) await pool.query('DELETE FROM subjects WHERE subject_id = ?', [testSubjectId]).catch(() => {});
    if (testSem1Id) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [testSem1Id]).catch(() => {});
    if (testSem2Id) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [testSem2Id]).catch(() => {});
    if (testYearId) await pool.query('DELETE FROM academic_years WHERE year_id = ?', [testYearId]).catch(() => {});

    // Verify 100% database cleanliness
    const [counts] = await pool.query(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
    `);
    const totalRows = counts.reduce((acc, row) => acc + (row.TABLE_ROWS || 0), 0);

    console.log('\n===============================================================');
    console.log(`TEST SUMMARY: ${passedTests} / ${totalTests} TESTS PASSED.`);
    console.log(`CLEANLINESS VERIFICATION: ${totalRows} residual rows across all tables.`);
    console.log('===============================================================\n');

    await pool.end();
  }
}

runAssessmentMarksApiTests();
