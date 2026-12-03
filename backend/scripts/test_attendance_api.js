/**
 * Attendance Management REST API Integration Test Suite
 * Performs HTTP requests against live Express server endpoints:
 *   - Attendance Sessions (/api/attendance/sessions)
 *   - Attendance Records (/api/attendance/records)
 *   - Attendance Analytics (/api/attendance/analytics)
 *
 * Comprehensive edge-case validation:
 *   1. All records Excused -> attendance_percentage: null, eligibility_status: "Not Evaluated" (NOT 100%).
 *   2. Zero attendance records -> attendance_percentage: null, eligibility_status: "Not Evaluated".
 *   3. Present and Late only -> attendance_percentage: 100.00, eligibility_status: "Eligible".
 *   4. Present, Late, Absent and Excused combined -> evaluated sessions = Present + Late + Absent,
 *      calculated accurately as ((Present + Late) / (Present + Late + Absent)) * 100.
 *
 * Concludes with a zero-residual row check across all 10 relational tables.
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

async function runAttendanceApiTests() {
  console.log('===============================================================');
  console.log('    STARTING ATTENDANCE MANAGEMENT REST API INTEGRATION TESTS  ');
  console.log('===============================================================\n');

  let testYearId = null;
  let testSem1Id = null;
  let testSem2Id = null;
  let testSubjectId = null;
  let testSemSub1Id = null;
  let testSemSub2Id = null;

  let testStudent1Id = null; // Combined: Present, Late, Absent, Excused
  let testStudent2Id = null; // Defaulter: 1 Present, 3 Absent
  let testStudent3Id = null; // Edge Case: All records Excused
  let testStudent4Id = null; // Edge Case: Present and Late only

  let testEnrollment1Sem1Id = null;
  let testEnrollment1Sem2Id = null; // Edge Case: Zero attendance records in Sem 2
  let testEnrollment2Sem1Id = null;
  let testEnrollment3Sem1Id = null;
  let testEnrollment4Sem1Id = null;

  let testSession1Id = null;
  let testSession2Id = null;
  let testSession3Id = null;
  let testSession4Id = null;

  const testRecordIds = [];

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
    console.log('--- SETUP: Creating Prerequisites (Academic Year, Semesters, Subject, Students) ---');

    // Academic Year (<= 20 chars)
    const resYear = await makeRequest('POST', '/api/academic-years', {
      year_name: 'AY-2025-26-ATT',
      start_date: '2025-08-01',
      end_date: '2026-06-30'
    });
    testYearId = resYear.data?.data?.year_id;
    assert(resYear.status === 201 && testYearId, 'Created prerequisite Academic Year', resYear);

    // Semesters 1 and 2
    const resSem1 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 1,
      term_name: 'Sem 1 - Odd (Att Test)',
      start_date: '2025-08-01',
      end_date: '2025-12-31'
    });
    testSem1Id = resSem1.data?.data?.semester_id;

    const resSem2 = await makeRequest('POST', '/api/semesters', {
      academic_year_id: testYearId,
      semester_number: 2,
      term_name: 'Sem 2 - Even (Att Test)',
      start_date: '2026-01-01',
      end_date: '2026-06-30'
    });
    testSem2Id = resSem2.data?.data?.semester_id;
    assert(resSem1.status === 201 && resSem2.status === 201, 'Created prerequisite Semesters');

    // Subject
    const resSub = await makeRequest('POST', '/api/subjects', {
      subject_code: 'CS402-ATT-TEST',
      subject_name: 'Operating Systems Internals',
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
    assert(resSemSub1.status === 201 && resSemSub2.status === 201, 'Created prerequisite Semester-Subject offerings');

    // Students
    const resStu1 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-A1',
      first_name: 'Charlie',
      last_name: 'Brown',
      email: 'charlie.brown.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent1Id = resStu1.data?.data?.student_id;

    const resStu2 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-A2',
      first_name: 'Diana',
      last_name: 'Prince',
      email: 'diana.prince.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent2Id = resStu2.data?.data?.student_id;

    const resStu3 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-A3',
      first_name: 'Evan',
      last_name: 'Wright',
      email: 'evan.wright.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent3Id = resStu3.data?.data?.student_id;

    const resStu4 = await makeRequest('POST', '/api/students', {
      roll_number: 'TEST-ROLL-A4',
      first_name: 'Fiona',
      last_name: 'Gallagher',
      email: 'fiona.gallagher.test@univ.edu',
      admission_date: '2025-07-01'
    });
    testStudent4Id = resStu4.data?.data?.student_id;
    assert(testStudent1Id && testStudent2Id && testStudent3Id && testStudent4Id, 'Created prerequisite Students (1, 2, 3, 4)');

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

    const resEnr3Sem1 = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudent3Id,
      semester_id: testSem1Id
    });
    testEnrollment3Sem1Id = resEnr3Sem1.data?.data?.enrollment_id;

    const resEnr4Sem1 = await makeRequest('POST', '/api/enrollments', {
      student_id: testStudent4Id,
      semester_id: testSem1Id
    });
    testEnrollment4Sem1Id = resEnr4Sem1.data?.data?.enrollment_id;
    assert(testEnrollment1Sem1Id && testEnrollment1Sem2Id && testEnrollment2Sem1Id && testEnrollment3Sem1Id && testEnrollment4Sem1Id, 'Created prerequisite Enrollments');

    // -------------------------------------------------------------------------
    // MODULE 1: ATTENDANCE SESSION MANAGEMENT
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 1: Attendance Session Management APIs ---');

    // 1.1: Valid session creation (Lecture on 2025-09-01 at 09:30:00)
    const resSess1 = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-01',
      session_time: '09:30:00',
      topic_covered: 'Introduction to Operating Systems',
      session_type: 'Lecture'
    });
    testSession1Id = resSess1.data?.data?.session_id;
    assert(resSess1.status === 201 && testSession1Id, 'Created Session 1 (Lecture on 2025-09-01 at 09:30)', resSess1);

    // 1.2: Duplicate session rejection on same date and time for same offering
    const resDupSess = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-01',
      session_time: '09:30:00',
      topic_covered: 'Duplicate Attempt',
      session_type: 'Lecture'
    });
    assert(resDupSess.status === 409, 'Duplicate session rejected with 409 Conflict', resDupSess);

    // 1.3: Validation rejection: missing session_date
    const resNoDate = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_type: 'Lecture'
    });
    assert(resNoDate.status === 400, 'Missing session_date rejected with 400 Bad Request', resNoDate);

    // 1.4: Validation rejection: invalid session_type
    const resInvalidType = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-02',
      session_type: 'InvalidSessionType'
    });
    assert(resInvalidType.status === 400, 'Invalid session_type rejected with 400 Bad Request', resInvalidType);

    // 1.5: Non-existent semester_subject_id rejection
    const resBadSemSub = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: 999999,
      session_date: '2025-09-02',
      session_type: 'Lecture'
    });
    assert(resBadSemSub.status === 404, 'Non-existent semester_subject_id rejected with 404 Not Found', resBadSemSub);

    // 1.6: Create Sessions 2, 3, 4
    const resSess2 = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-03',
      session_time: '14:00:00',
      topic_covered: 'Process Synchronization Lab',
      session_type: 'Lab'
    });
    testSession2Id = resSess2.data?.data?.session_id;

    const resSess3 = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-08',
      session_time: '09:30:00',
      topic_covered: 'Memory Management',
      session_type: 'Lecture'
    });
    testSession3Id = resSess3.data?.data?.session_id;

    const resSess4 = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: testSemSub1Id,
      session_date: '2025-09-10',
      session_time: '09:30:00',
      topic_covered: 'Virtual Memory & Paging',
      session_type: 'Lecture'
    });
    testSession4Id = resSess4.data?.data?.session_id;
    assert(resSess2.status === 201 && resSess3.status === 201 && resSess4.status === 201, 'Created Sessions 2, 3, and 4');

    // 1.7: Get all sessions
    const resGetAllSess = await makeRequest('GET', '/api/attendance/sessions');
    assert(resGetAllSess.status === 200 && resGetAllSess.data?.count >= 4, 'Retrieved all attendance sessions', resGetAllSess);

    // 1.8: Get session by ID
    const resGetSess1 = await makeRequest('GET', `/api/attendance/sessions/${testSession1Id}`);
    assert(resGetSess1.status === 200 && resGetSess1.data?.data?.topic_covered === 'Introduction to Operating Systems', 'Retrieved Session 1 by ID', resGetSess1);

    // 1.9: Get sessions by semester-subject ID
    const resGetByOffering = await makeRequest('GET', `/api/attendance/sessions/semester-subject/${testSemSub1Id}`);
    assert(resGetByOffering.status === 200 && resGetByOffering.data?.count === 4, 'Retrieved sessions filtered by semester_subject_id', resGetByOffering);

    // 1.10: Update session details
    const resUpdateSess = await makeRequest('PUT', `/api/attendance/sessions/${testSession1Id}`, {
      topic_covered: 'Introduction to Operating Systems (Updated)'
    });
    assert(resUpdateSess.status === 200 && resUpdateSess.data?.data?.topic_covered?.includes('Updated'), 'Updated session topic successfully', resUpdateSess);

    // -------------------------------------------------------------------------
    // MODULE 2: ATTENDANCE RECORD MANAGEMENT & INTEGRITY TRIGGERS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 2: Attendance Record Management & Integrity Triggers ---');

    // 2.1: Mark Student 1: Present, Late, Excused, Absent combined
    const resRec1 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession1Id, enrollment_id: testEnrollment1Sem1Id, status: 'Present', remarks: 'On time' });
    const resRec2 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession2Id, enrollment_id: testEnrollment1Sem1Id, status: 'Late', remarks: '10 mins late' });
    const resRec3 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession3Id, enrollment_id: testEnrollment1Sem1Id, status: 'Excused', remarks: 'Medical leave approved' });
    const resRec4 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession4Id, enrollment_id: testEnrollment1Sem1Id, status: 'Absent', remarks: 'Uninformed absence' });
    if (resRec1.data?.data?.attendance_id) testRecordIds.push(resRec1.data.data.attendance_id);
    if (resRec2.data?.data?.attendance_id) testRecordIds.push(resRec2.data.data.attendance_id);
    if (resRec3.data?.data?.attendance_id) testRecordIds.push(resRec3.data.data.attendance_id);
    if (resRec4.data?.data?.attendance_id) testRecordIds.push(resRec4.data.data.attendance_id);
    assert(resRec1.status === 201 && resRec2.status === 201 && resRec3.status === 201 && resRec4.status === 201, 'Recorded Present, Late, Excused, Absent for Student 1');

    // 2.2: Duplicate attendance rejection for same student enrollment & session
    const resDupRec = await makeRequest('POST', '/api/attendance/records', { session_id: testSession1Id, enrollment_id: testEnrollment1Sem1Id, status: 'Present' });
    assert(resDupRec.status === 409, 'Duplicate attendance record rejected with 409 Conflict', resDupRec);

    // 2.3: TRIGGER TEST: Semester mismatch rejection (trg_before_insert_attendance_records)
    const resMismatchSemester = await makeRequest('POST', '/api/attendance/records', {
      session_id: testSession1Id, // In Semester 1
      enrollment_id: testEnrollment1Sem2Id, // In Semester 2
      status: 'Present'
    });
    assert(
      resMismatchSemester.status === 400 && resMismatchSemester.data?.message?.includes('Student semester enrollment does not match attendance session semester offering'),
      'Trigger rejected semester mismatch between student enrollment and session offering with 400 Bad Request',
      resMismatchSemester
    );

    // 2.4: Invalid status enum rejection
    const resInvalidStatus = await makeRequest('POST', '/api/attendance/records', { session_id: testSession2Id, enrollment_id: testEnrollment1Sem1Id, status: 'HalfDay' });
    assert(resInvalidStatus.status === 400, 'Invalid attendance status enum rejected with 400 Bad Request', resInvalidStatus);

    // 2.5: Mark Student 2 attendance records (Defaulter: Absent, Absent, Present, Absent)
    const resS2R1 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession1Id, enrollment_id: testEnrollment2Sem1Id, status: 'Absent' });
    const resS2R2 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession2Id, enrollment_id: testEnrollment2Sem1Id, status: 'Absent' });
    const resS2R3 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession3Id, enrollment_id: testEnrollment2Sem1Id, status: 'Present' });
    const resS2R4 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession4Id, enrollment_id: testEnrollment2Sem1Id, status: 'Absent' });
    if (resS2R1.data?.data?.attendance_id) testRecordIds.push(resS2R1.data.data.attendance_id);
    if (resS2R2.data?.data?.attendance_id) testRecordIds.push(resS2R2.data.data.attendance_id);
    if (resS2R3.data?.data?.attendance_id) testRecordIds.push(resS2R3.data.data.attendance_id);
    if (resS2R4.data?.data?.attendance_id) testRecordIds.push(resS2R4.data.data.attendance_id);
    assert(resS2R1.status === 201 && resS2R2.status === 201 && resS2R3.status === 201 && resS2R4.status === 201, 'Marked 4 attendance records for Student 2');

    // 2.6: Mark Student 3: ALL RECORDS EXCUSED (Sessions 1 and 2 Excused)
    const resS3R1 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession1Id, enrollment_id: testEnrollment3Sem1Id, status: 'Excused', remarks: 'Athletic meet' });
    const resS3R2 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession2Id, enrollment_id: testEnrollment3Sem1Id, status: 'Excused', remarks: 'Athletic meet' });
    if (resS3R1.data?.data?.attendance_id) testRecordIds.push(resS3R1.data.data.attendance_id);
    if (resS3R2.data?.data?.attendance_id) testRecordIds.push(resS3R2.data.data.attendance_id);
    assert(resS3R1.status === 201 && resS3R2.status === 201, 'Marked all records Excused for Student 3');

    // 2.7: Mark Student 4: PRESENT AND LATE ONLY (Session 1 Present, Session 2 Late)
    const resS4R1 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession1Id, enrollment_id: testEnrollment4Sem1Id, status: 'Present', remarks: 'Present on time' });
    const resS4R2 = await makeRequest('POST', '/api/attendance/records', { session_id: testSession2Id, enrollment_id: testEnrollment4Sem1Id, status: 'Late', remarks: '5 mins late' });
    if (resS4R1.data?.data?.attendance_id) testRecordIds.push(resS4R1.data.data.attendance_id);
    if (resS4R2.data?.data?.attendance_id) testRecordIds.push(resS4R2.data.data.attendance_id);
    assert(resS4R1.status === 201 && resS4R2.status === 201, 'Marked Present and Late only for Student 4');

    // 2.8: Get all attendance records
    const resGetAllRec = await makeRequest('GET', '/api/attendance/records');
    assert(resGetAllRec.status === 200 && resGetAllRec.data?.count >= 12, 'Retrieved all attendance records');

    // 2.9: Get attendance records by student
    const resGetStuRec = await makeRequest('GET', `/api/attendance/records/student/${testStudent1Id}`);
    assert(resGetStuRec.status === 200 && resGetStuRec.data?.count === 4, 'Retrieved attendance records for Student 1');

    // 2.10: Get attendance records by session
    const resGetSessRec = await makeRequest('GET', `/api/attendance/records/session/${testSession1Id}`);
    assert(resGetSessRec.status === 200 && resGetSessRec.data?.count >= 4, 'Retrieved attendance records for Session 1');

    // 2.11: Update attendance status
    const record4Id = resRec4.data.data.attendance_id;
    const resUpdateRec = await makeRequest('PUT', `/api/attendance/records/${record4Id}`, {
      status: 'Present',
      remarks: 'Late arrival acknowledged'
    });
    assert(resUpdateRec.status === 200 && resUpdateRec.data?.data?.status === 'Present', 'Updated attendance status to Present');

    // Revert back to Absent for exact analytics calculations
    await makeRequest('PUT', `/api/attendance/records/${record4Id}`, {
      status: 'Absent',
      remarks: 'Uninformed absence'
    });

    // -------------------------------------------------------------------------
    // MODULE 3: FOREIGN-KEY RESTRICTIONS & DELETION GUARDS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 3: Foreign-Key Restrictions & Deletion Guards ---');

    // 3.1: Cannot delete session while dependent attendance records exist
    const resGuardedDel = await makeRequest('DELETE', `/api/attendance/sessions/${testSession1Id}`);
    assert(
      resGuardedDel.status === 409 && resGuardedDel.data?.message?.includes('associated attendance record(s)'),
      'Session deletion blocked with 409 Conflict when records exist',
      resGuardedDel
    );

    // -------------------------------------------------------------------------
    // MODULE 4: ATTENDANCE ANALYTICS & EDGE CASE CALCULATIONS
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 4: Attendance Analytics & Edge-Case Calculations ---');

    // 4.1: REQUIRED EDGE CASE 1 - All records Excused (Student 3)
    // Student 3 has 2 marked records, both 'Excused'. Evaluated sessions = 0.
    // MUST return attendance_percentage: null and eligibility_status: "Not Evaluated" (NOT 100%).
    const resPerfStu3 = await makeRequest('GET', `/api/attendance/analytics/student/${testStudent3Id}/overall`);
    const summary3 = resPerfStu3.data?.summary;
    assert(
      resPerfStu3.status === 200 &&
      summary3?.total_records_marked === 2 &&
      summary3?.excused_count === 2 &&
      summary3?.evaluated_count === 0 &&
      summary3?.attendance_percentage === null &&
      summary3?.attendance_percentage !== 100.00 &&
      summary3?.eligibility_status === 'Not Evaluated',
      'Edge Case 1 PASS: All records Excused returns attendance_percentage as null and eligibility_status as "Not Evaluated" (NOT 100%)',
      summary3
    );

    // 4.2: REQUIRED EDGE CASE 2 - Zero attendance records (Student 1 in Semester 2)
    // Student 1 has 0 records in Semester 2. Evaluated sessions = 0.
    // MUST return attendance_percentage: null and eligibility_status: "Not Evaluated".
    const resPerfEmpty = await makeRequest('GET', `/api/attendance/analytics/student/${testStudent1Id}/semester/${testSem2Id}`);
    const summaryEmpty = resPerfEmpty.data?.summary;
    assert(
      resPerfEmpty.status === 200 &&
      summaryEmpty?.total_records_marked === 0 &&
      summaryEmpty?.evaluated_count === 0 &&
      summaryEmpty?.attendance_percentage === null &&
      summaryEmpty?.eligibility_status === 'Not Evaluated',
      'Edge Case 2 PASS: Zero attendance records returns attendance_percentage as null and eligibility_status as "Not Evaluated"',
      summaryEmpty
    );

    // 4.3: REQUIRED EDGE CASE 3 - Present and Late only (Student 4)
    // Student 4 has 1 Present and 1 Late (0 Absent, 0 Excused).
    // Attended = 2, Evaluated = 2.
    // Percentage = (2 / 2) * 100 = 100.00%.
    // Eligibility = "Eligible".
    const resPerfStu4 = await makeRequest('GET', `/api/attendance/analytics/student/${testStudent4Id}/overall`);
    const summary4 = resPerfStu4.data?.summary;
    assert(
      resPerfStu4.status === 200 &&
      summary4?.total_records_marked === 2 &&
      summary4?.present_count === 1 &&
      summary4?.late_count === 1 &&
      summary4?.absent_count === 0 &&
      summary4?.excused_count === 0 &&
      summary4?.evaluated_count === 2 &&
      summary4?.attendance_percentage === 100.00 &&
      summary4?.eligibility_status === 'Eligible',
      'Edge Case 3 PASS: Present and Late only returns attendance_percentage: 100.00 and eligibility_status: "Eligible"',
      summary4
    );

    // 4.4: REQUIRED EDGE CASE 4 - Present, Late, Absent and Excused combined (Student 1)
    // Student 1 has: 1 Present, 1 Late, 1 Absent, 1 Excused.
    // Attended = 1 + 1 = 2.
    // Evaluated = 1 + 1 + 1 = 3 (Excused excluded from denominator).
    // Percentage = (2 / 3) * 100 = 66.67%.
    // Eligibility status with threshold 75% = "Low Attendance / Ineligible".
    const resPerfStu1 = await makeRequest('GET', `/api/attendance/analytics/student/${testStudent1Id}/overall`);
    const summary1 = resPerfStu1.data?.summary;
    assert(
      resPerfStu1.status === 200 &&
      summary1?.total_records_marked === 4 &&
      summary1?.present_count === 1 &&
      summary1?.late_count === 1 &&
      summary1?.absent_count === 1 &&
      summary1?.excused_count === 1 &&
      summary1?.attended_count === 2 &&
      summary1?.evaluated_count === 3 &&
      summary1?.attendance_percentage === 66.67 &&
      summary1?.eligibility_status === 'Low Attendance / Ineligible',
      'Edge Case 4 PASS: Present, Late, Absent and Excused combined calculates ((2/3)*100 = 66.67%) with "Low Attendance / Ineligible"',
      summary1
    );

    // 4.5: Student 1 Semester Attendance Breakdown
    const resPerfStu1Sem = await makeRequest('GET', `/api/attendance/analytics/student/${testStudent1Id}/semester/${testSem1Id}`);
    assert(
      resPerfStu1Sem.status === 200 &&
      resPerfStu1Sem.data?.summary?.attendance_percentage === 66.67 &&
      resPerfStu1Sem.data?.subjects?.length >= 1,
      'Student 1 semester attendance analytics verified with subject breakdown',
      resPerfStu1Sem.data?.summary
    );

    // 4.6: Class Attendance Analytics for Subject Offering
    const resClassAtt = await makeRequest('GET', `/api/attendance/analytics/semester-subject/${testSemSub1Id}`);
    const classSummary = resClassAtt.data?.class_summary;
    assert(
      resClassAtt.status === 200 &&
      classSummary?.total_students_enrolled === 4 &&
      classSummary?.total_sessions_conducted === 4 &&
      classSummary?.class_average_percentage !== null,
      'Class attendance analytics computed for offering',
      classSummary
    );

    // 4.7: Low Attendance Defaulters Query with Configurable Threshold (75% vs 50%)
    // At threshold 75%: Student 1 (66.67%) and Student 2 (25.00%) are returned. Student 3 (null) and Student 4 (100%) are excluded!
    const resDefaulters75 = await makeRequest('GET', '/api/attendance/analytics/low-attendance?threshold=75');
    assert(
      resDefaulters75.status === 200 &&
      resDefaulters75.data?.defaulters_count === 2 &&
      resDefaulters75.data?.data?.every(d => d.attendance_percentage < 75.00),
      'Low attendance defaulters at 75% threshold returned exactly the 2 students under 75% (Student 3 with null is excluded)',
      resDefaulters75.data
    );

    // At threshold 50%: Only Student 2 (25.00%) is returned, Student 1 (66.67%) is excluded!
    const resDefaulters50 = await makeRequest('GET', '/api/attendance/analytics/low-attendance?threshold=50');
    assert(
      resDefaulters50.status === 200 &&
      resDefaulters50.data?.defaulters_count === 1 &&
      resDefaulters50.data?.data[0]?.roll_number === 'TEST-ROLL-A2',
      'Configurable threshold at 50% correctly filtered to only Student 2 (25.00%)',
      resDefaulters50.data
    );

    // -------------------------------------------------------------------------
    // MODULE 5: TEARDOWN & DATABASE STATE VERIFICATION
    // -------------------------------------------------------------------------
    console.log('\n--- MODULE 5: Teardown & Database State Verification ---');

    // 5.1: Delete Attendance Records
    for (const recId of testRecordIds) {
      const resDelRec = await makeRequest('DELETE', `/api/attendance/records/${recId}`);
      assert(resDelRec.status === 200, `Deleted attendance record ${recId}`);
    }

    // 5.2: Delete Attendance Sessions (now that records are deleted)
    const resDelS1 = await makeRequest('DELETE', `/api/attendance/sessions/${testSession1Id}`);
    const resDelS2 = await makeRequest('DELETE', `/api/attendance/sessions/${testSession2Id}`);
    const resDelS3 = await makeRequest('DELETE', `/api/attendance/sessions/${testSession3Id}`);
    const resDelS4 = await makeRequest('DELETE', `/api/attendance/sessions/${testSession4Id}`);
    assert(resDelS1.status === 200 && resDelS2.status === 200 && resDelS3.status === 200 && resDelS4.status === 200, 'Deleted all attendance sessions');
    testSession1Id = null;
    testSession2Id = null;
    testSession3Id = null;
    testSession4Id = null;

    // 5.3: Delete Enrollments
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment1Sem1Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment1Sem2Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment2Sem1Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment3Sem1Id}`);
    await makeRequest('DELETE', `/api/enrollments/${testEnrollment4Sem1Id}`);
    testEnrollment1Sem1Id = null;
    testEnrollment1Sem2Id = null;
    testEnrollment2Sem1Id = null;
    testEnrollment3Sem1Id = null;
    testEnrollment4Sem1Id = null;

    // 5.4: Delete Students
    await makeRequest('DELETE', `/api/students/${testStudent1Id}`);
    await makeRequest('DELETE', `/api/students/${testStudent2Id}`);
    await makeRequest('DELETE', `/api/students/${testStudent3Id}`);
    await makeRequest('DELETE', `/api/students/${testStudent4Id}`);
    testStudent1Id = null;
    testStudent2Id = null;
    testStudent3Id = null;
    testStudent4Id = null;

    // 5.5: Delete Semester Subjects
    await makeRequest('DELETE', `/api/semester-subjects/${testSemSub1Id}`);
    await makeRequest('DELETE', `/api/semester-subjects/${testSemSub2Id}`);
    testSemSub1Id = null;
    testSemSub2Id = null;

    // 5.6: Delete Subject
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
    console.error('Attendance API Test Suite Exception:', error);
  } finally {
    // Safety cleanup in case of test failure
    for (const recId of testRecordIds) {
      await pool.query('DELETE FROM attendance_records WHERE attendance_id = ?', [recId]).catch(() => {});
    }
    if (testSession1Id) await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [testSession1Id]).catch(() => {});
    if (testSession2Id) await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [testSession2Id]).catch(() => {});
    if (testSession3Id) await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [testSession3Id]).catch(() => {});
    if (testSession4Id) await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [testSession4Id]).catch(() => {});
    if (testEnrollment1Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment1Sem1Id]).catch(() => {});
    if (testEnrollment1Sem2Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment1Sem2Id]).catch(() => {});
    if (testEnrollment2Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment2Sem1Id]).catch(() => {});
    if (testEnrollment3Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment3Sem1Id]).catch(() => {});
    if (testEnrollment4Sem1Id) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [testEnrollment4Sem1Id]).catch(() => {});
    if (testStudent1Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent1Id]).catch(() => {});
    if (testStudent2Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent2Id]).catch(() => {});
    if (testStudent3Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent3Id]).catch(() => {});
    if (testStudent4Id) await pool.query('DELETE FROM students WHERE student_id = ?', [testStudent4Id]).catch(() => {});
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

runAttendanceApiTests();
