/**
 * Role-Based Access Control (RBAC) & Record-Level Authorization Test Suite
 * Validates:
 *   1. Unauthenticated requests are rejected across all protected API routes (HTTP 401).
 *   2. Admin has complete privileges across all entities.
 *   3. Teacher is restricted to assigned offerings and cannot access or modify unassigned offerings or unrelated students (HTTP 403).
 *   4. Student is restricted strictly to their own records and receives HTTP 403 on other students' records or write operations.
 *   5. Full teardown ensures complete database cleanliness and preserves production Admin (user_id = 1).
 */
const http = require('http');
const { pool } = require('../config/db');
const { generateToken, hashPassword } = require('../utils/authUtils');

// Helper to make HTTP requests with optional Bearer token
function makeRequest(method, path, body = null, token = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const headers = {
      'Content-Type': 'application/json',
      ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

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

let totalTests = 0;
let passedTests = 0;

function assert(condition, testName, details = null) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  [PASS] Test ${totalTests}: ${testName}`);
  } else {
    console.error(`  [FAIL] Test ${totalTests}: ${testName}`);
    if (details) {
      console.error('         Details:', typeof details === 'object' ? JSON.stringify(details) : details);
    }
  }
}

async function runRBACTests() {
  console.log('===============================================================');
  console.log('       STARTING RBAC & RECORD-LEVEL AUTHORIZATION TESTS        ');
  console.log('===============================================================\n');

  // Track created fixtures for guaranteed cleanup
  const cleanup = {
    markIds: [],
    attendanceRecordIds: [],
    assessmentIds: [],
    sessionIds: [],
    semSubIds: [],
    enrollmentIds: [],
    subjectIds: [],
    semesterIds: [],
    yearIds: [],
    studentIds: [],
    teacherIds: [],
    userIds: []
  };

  try {
    // -------------------------------------------------------------------------
    // SUITE 1: UNAUTHENTICATED REQUESTS REJECTION (HTTP 401)
    // -------------------------------------------------------------------------
    console.log('--- SUITE 1: Unauthenticated Requests Rejection (HTTP 401) ---');

    const protectedEndpoints = [
      { method: 'GET', path: '/api/students', desc: 'Students List' },
      { method: 'GET', path: '/api/academic-years', desc: 'Academic Years List' },
      { method: 'GET', path: '/api/semesters', desc: 'Semesters List' },
      { method: 'GET', path: '/api/subjects', desc: 'Subjects List' },
      { method: 'GET', path: '/api/semester-subjects', desc: 'Semester Subjects List' },
      { method: 'GET', path: '/api/enrollments', desc: 'Enrollments List' },
      { method: 'GET', path: '/api/assessments', desc: 'Assessments List' },
      { method: 'GET', path: '/api/marks', desc: 'Marks List' },
      { method: 'GET', path: '/api/performance/student/1/overall', desc: 'Overall Performance' },
      { method: 'GET', path: '/api/attendance/sessions', desc: 'Attendance Sessions List' },
      { method: 'GET', path: '/api/attendance/records', desc: 'Attendance Records List' },
      { method: 'GET', path: '/api/attendance/analytics/low-attendance', desc: 'Low Attendance Analytics' }
    ];

    for (const ep of protectedEndpoints) {
      const res = await makeRequest(ep.method, ep.path, null, null);
      assert(res.status === 401, `Unauthenticated ${ep.method} ${ep.path} (${ep.desc}) returns HTTP 401`, res);
    }

    // -------------------------------------------------------------------------
    // SETUP FIXTURES FOR RBAC AND RECORD-LEVEL ACCESS
    // -------------------------------------------------------------------------
    console.log('\n--- SETUP: Creating RBAC Test Fixtures (Admin, Teachers, Students, Offerings) ---');

    const defaultPwdHash = await hashPassword('RBACSecurePass123!');

    // 1. Admin Token (Production Admin user_id: 1)
    const [adminRows] = await pool.query('SELECT user_id, role, token_version FROM users WHERE user_id = 1 LIMIT 1');
    const adminToken = generateToken({ user_id: 1, role: 'Admin', token_version: adminRows[0]?.token_version || 1 });

    // 2. Academic Year & Semester
    const [yrRes] = await pool.query(
      `INSERT INTO academic_years (year_name, start_date, end_date) VALUES ('AY_RBAC_TEST_2026', '2026-01-01', '2026-12-31')`
    );
    const yearId = yrRes.insertId;
    cleanup.yearIds.push(yearId);

    const [semRes] = await pool.query(
      `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) 
       VALUES (?, 1, 'Fall RBAC 2026', '2026-01-01', '2026-06-30')`,
      [yearId]
    );
    const semId = semRes.insertId;
    cleanup.semesterIds.push(semId);

    // 3. Subjects A & B
    const [subARes] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES ('CS_RBAC_A', 'Subject Taught By A', 4.0, 'Computer Science')`
    );
    const subjectAId = subARes.insertId;
    cleanup.subjectIds.push(subjectAId);

    const [subBRes] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES ('CS_RBAC_B', 'Subject Taught By B', 4.0, 'Data Science')`
    );
    const subjectBId = subBRes.insertId;
    cleanup.subjectIds.push(subjectBId);

    // 4. Create Teacher A User & Faculty Record
    const [uTeacherARes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, is_active, token_version)
       VALUES ('teacher.a@rbac.edu', ?, 'Teacher', 1, 1)`,
      [defaultPwdHash]
    );
    const teacherAUserId = uTeacherARes.insertId;
    cleanup.userIds.push(teacherAUserId);

    const [tARes] = await pool.query(
      `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, phone, department, designation)
       VALUES (?, 'TCH_RBAC_A', 'Teacher', 'Alpha', '9811111111', 'Computer Science', 'Assistant Professor')`,
      [teacherAUserId]
    );
    const teacherAId = tARes.insertId;
    cleanup.teacherIds.push(teacherAId);
    const teacherAToken = generateToken({ user_id: teacherAUserId, role: 'Teacher', token_version: 1 });

    // 5. Create Teacher B User & Faculty Record
    const [uTeacherBRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, is_active, token_version)
       VALUES ('teacher.b@rbac.edu', ?, 'Teacher', 1, 1)`,
      [defaultPwdHash]
    );
    const teacherBUserId = uTeacherBRes.insertId;
    cleanup.userIds.push(teacherBUserId);

    const [tBRes] = await pool.query(
      `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, phone, department, designation)
       VALUES (?, 'TCH_RBAC_B', 'Teacher', 'Beta', '9822222222', 'Data Science', 'Associate Professor')`,
      [teacherBUserId]
    );
    const teacherBId = tBRes.insertId;
    cleanup.teacherIds.push(teacherBId);
    const teacherBToken = generateToken({ user_id: teacherBUserId, role: 'Teacher', token_version: 1 });

    // 6. Semester-Subject Offerings:
    // Offering A taught by Teacher A
    const [offARes] = await pool.query(
      `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id) VALUES (?, ?, ?)`,
      [semId, subjectAId, teacherAId]
    );
    const offeringAId = offARes.insertId;
    cleanup.semSubIds.push(offeringAId);

    // Offering B taught by Teacher B
    const [offBRes] = await pool.query(
      `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id) VALUES (?, ?, ?)`,
      [semId, subjectBId, teacherBId]
    );
    const offeringBId = offBRes.insertId;
    cleanup.semSubIds.push(offeringBId);

    // 7. Students A & B
    const [stuARes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, phone, date_of_birth, gender, admission_date, status)
       VALUES ('ROLL_RBAC_A', 'Student', 'Alpha', 'student.a@rbac.edu', '9833333333', '2004-01-01', 'Female', '2026-01-01', 'Active')`
    );
    const studentAId = stuARes.insertId;
    cleanup.studentIds.push(studentAId);

    const [uStudentARes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES ('student.a@rbac.edu', ?, 'Student', ?, 1, 1)`,
      [defaultPwdHash, studentAId]
    );
    const studentAUserId = uStudentARes.insertId;
    cleanup.userIds.push(studentAUserId);
    const studentAToken = generateToken({ user_id: studentAUserId, role: 'Student', token_version: 1 });

    const [stuBRes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, phone, date_of_birth, gender, admission_date, status)
       VALUES ('ROLL_RBAC_B', 'Student', 'Beta', 'student.b@rbac.edu', '9844444444', '2004-02-02', 'Male', '2026-01-01', 'Active')`
    );
    const studentBId = stuBRes.insertId;
    cleanup.studentIds.push(studentBId);

    const [uStudentBRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES ('student.b@rbac.edu', ?, 'Student', ?, 1, 1)`,
      [defaultPwdHash, studentBId]
    );
    const studentBUserId = uStudentBRes.insertId;
    cleanup.userIds.push(studentBUserId);
    const studentBToken = generateToken({ user_id: studentBUserId, role: 'Student', token_version: 1 });

    // 8. Enrollments for Students A and B in Semester 1
    const [enrARes] = await pool.query(
      `INSERT INTO student_semesters (student_id, semester_id, enrollment_status, enrollment_date) VALUES (?, ?, 'Enrolled', '2026-01-01')`,
      [studentAId, semId]
    );
    const enrollmentAId = enrARes.insertId;
    cleanup.enrollmentIds.push(enrollmentAId);

    const [enrBRes] = await pool.query(
      `INSERT INTO student_semesters (student_id, semester_id, enrollment_status, enrollment_date) VALUES (?, ?, 'Enrolled', '2026-01-01')`,
      [studentBId, semId]
    );
    const enrollmentBId = enrBRes.insertId;
    cleanup.enrollmentIds.push(enrollmentBId);

    // 9. Assessments for Offering A (Teacher A) and Offering B (Teacher B)
    const [assARes] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage)
       VALUES (?, 'Assignment A1', 'Assignment', 50.00, 20.00)`,
      [offeringAId]
    );
    const assessAId = assARes.insertId;
    cleanup.assessmentIds.push(assessAId);

    const [assBRes] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage)
       VALUES (?, 'Assignment B1', 'Assignment', 50.00, 20.00)`,
      [offeringBId]
    );
    const assessBId = assBRes.insertId;
    cleanup.assessmentIds.push(assessBId);

    // 10. Sessions for Offering A and Offering B
    const [sessARes] = await pool.query(
      `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, session_type, topic_covered)
       VALUES (?, '2026-02-01', '09:00:00', 'Lecture', 'Intro to Subject A')`,
      [offeringAId]
    );
    const sessionAId = sessARes.insertId;
    cleanup.sessionIds.push(sessionAId);

    const [sessBRes] = await pool.query(
      `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, session_type, topic_covered)
       VALUES (?, '2026-02-01', '11:00:00', 'Lecture', 'Intro to Subject B')`,
      [offeringBId]
    );
    const sessionBId = sessBRes.insertId;
    cleanup.sessionIds.push(sessionBId);

    console.log('  [✓] Fixtures created successfully.');

    // -------------------------------------------------------------------------
    // SUITE 2: ADMIN PRIVILEGES
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 2: Admin Full Privileges ---');

    // Admin can view all students
    const resAdminStu = await makeRequest('GET', '/api/students', null, adminToken);
    assert(resAdminStu.status === 200 && Array.isArray(resAdminStu.data?.data?.students), 'Admin can view all students', resAdminStu);

    // Admin can view all offerings
    const resAdminSemSub = await makeRequest('GET', '/api/semester-subjects', null, adminToken);
    assert(resAdminSemSub.status === 200, 'Admin can view all semester subjects', resAdminSemSub);

    // Admin can view Offering A and Offering B
    const resAdminOffA = await makeRequest('GET', `/api/semester-subjects/${offeringAId}`, null, adminToken);
    assert(resAdminOffA.status === 200, 'Admin can view Offering A', resAdminOffA);

    const resAdminOffB = await makeRequest('GET', `/api/semester-subjects/${offeringBId}`, null, adminToken);
    assert(resAdminOffB.status === 200, 'Admin can view Offering B', resAdminOffB);

    // Admin can create assessment on any offering
    const resAdminCreateAssess = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: offeringAId,
      assessment_name: 'Admin Quiz',
      assessment_type: 'Quiz',
      max_marks: 20,
      weightage_percentage: 10
    }, adminToken);
    assert(resAdminCreateAssess.status === 201, 'Admin can create assessment on any offering', resAdminCreateAssess);
    if (resAdminCreateAssess.data?.data?.assessment_id) {
      cleanup.assessmentIds.push(resAdminCreateAssess.data.data.assessment_id);
    }

    // -------------------------------------------------------------------------
    // SUITE 3: TEACHER ISOLATION & RECORD-LEVEL ACCESS
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 3: Teacher Isolation & Record-Level Access ---');

    // 3.1: Teacher A can access assigned Offering A
    const resTAOffA = await makeRequest('GET', `/api/semester-subjects/${offeringAId}`, null, teacherAToken);
    assert(resTAOffA.status === 200 && resTAOffA.data?.data?.semester_subject_id === offeringAId,
      'Teacher A can access assigned Offering A (HTTP 200)', resTAOffA);

    // 3.2: Teacher A CANNOT access Offering B (assigned to Teacher B) -> HTTP 403
    const resTAOffB = await makeRequest('GET', `/api/semester-subjects/${offeringBId}`, null, teacherAToken);
    assert(resTAOffB.status === 403,
      'Teacher A CANNOT access Offering B assigned to Teacher B (HTTP 403 Forbidden)', resTAOffB);

    // 3.3: Teacher A can access Assessment A
    const resTAAssA = await makeRequest('GET', `/api/assessments/${assessAId}`, null, teacherAToken);
    assert(resTAAssA.status === 200, 'Teacher A can access Assessment A in assigned offering (HTTP 200)', resTAAssA);

    // 3.4: Teacher A CANNOT access Assessment B in unassigned offering -> HTTP 403
    const resTAAssB = await makeRequest('GET', `/api/assessments/${assessBId}`, null, teacherAToken);
    assert(resTAAssB.status === 403, 'Teacher A CANNOT access Assessment B in unassigned offering (HTTP 403 Forbidden)', resTAAssB);

    // 3.5: Teacher A can create assessment in Offering A
    const resTACreateAssessA = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: offeringAId,
      assessment_name: 'Teacher A Quiz',
      assessment_type: 'Quiz',
      max_marks: 25,
      weightage_percentage: 10
    }, teacherAToken);
    assert(resTACreateAssessA.status === 201, 'Teacher A can create assessment in assigned Offering A (HTTP 201)', resTACreateAssessA);
    if (resTACreateAssessA.data?.data?.assessment_id) {
      cleanup.assessmentIds.push(resTACreateAssessA.data.data.assessment_id);
    }

    // 3.6: Teacher A CANNOT create assessment in Offering B -> HTTP 403
    const resTACreateAssessB = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: offeringBId,
      assessment_name: 'Teacher A Rogue Quiz',
      assessment_type: 'Quiz',
      max_marks: 25,
      weightage_percentage: 10
    }, teacherAToken);
    assert(resTACreateAssessB.status === 403, 'Teacher A CANNOT create assessment in unassigned Offering B (HTTP 403 Forbidden)', resTACreateAssessB);

    // 3.7: Teacher A can enter marks for enrolled Student A in Offering A / Assessment A
    const resTAMark = await makeRequest('POST', '/api/marks', {
      assessment_id: assessAId,
      enrollment_id: enrollmentAId,
      marks_obtained: 45.00,
      remarks: 'Excellent work'
    }, teacherAToken);
    assert(resTAMark.status === 201, 'Teacher A can enter marks for Student A in assigned Offering A (HTTP 201)', resTAMark);
    const markAId = resTAMark.data?.data?.mark_id;
    if (markAId) cleanup.markIds.push(markAId);

    // 3.8: Teacher A CANNOT enter marks in Offering B / Assessment B -> HTTP 403
    const resTAMarkB = await makeRequest('POST', '/api/marks', {
      assessment_id: assessBId,
      enrollment_id: enrollmentAId,
      marks_obtained: 40.00
    }, teacherAToken);
    assert(resTAMarkB.status === 403, 'Teacher A CANNOT enter marks for Assessment B in unassigned offering (HTTP 403 Forbidden)', resTAMarkB);

    // 3.9: Teacher B enters mark in Offering B / Assessment B for Student B
    const resTBMark = await makeRequest('POST', '/api/marks', {
      assessment_id: assessBId,
      enrollment_id: enrollmentBId,
      marks_obtained: 48.00,
      remarks: 'Teacher B grading'
    }, teacherBToken);
    assert(resTBMark.status === 201, 'Teacher B can enter marks for Student B in assigned Offering B (HTTP 201)', resTBMark);
    const markBId = resTBMark.data?.data?.mark_id;
    if (markBId) cleanup.markIds.push(markBId);

    // 3.10: Teacher A CANNOT view or update markBId (in Offering B) -> HTTP 403
    const resTAGetMarkB = await makeRequest('GET', `/api/marks/${markBId}`, null, teacherAToken);
    assert(resTAGetMarkB.status === 403, 'Teacher A CANNOT view Mark B from unassigned offering (HTTP 403 Forbidden)', resTAGetMarkB);

    const resTAUpdateMarkB = await makeRequest('PUT', `/api/marks/${markBId}`, { marks_obtained: 30.00 }, teacherAToken);
    assert(resTAUpdateMarkB.status === 403, 'Teacher A CANNOT update Mark B from unassigned offering (HTTP 403 Forbidden)', resTAUpdateMarkB);

    // 3.11: Teacher A can mark attendance for Student A in Session A
    const resTAAtt = await makeRequest('POST', '/api/attendance/records', {
      session_id: sessionAId,
      enrollment_id: enrollmentAId,
      status: 'Present',
      remarks: 'On time'
    }, teacherAToken);
    assert(resTAAtt.status === 201, 'Teacher A can mark attendance in assigned Session A (HTTP 201)', resTAAtt);
    const attRecAId = resTAAtt.data?.data?.attendance_id;
    if (attRecAId) cleanup.attendanceRecordIds.push(attRecAId);

    // 3.12: Teacher A CANNOT mark attendance in Session B (Offering B) -> HTTP 403
    const resTAAttB = await makeRequest('POST', '/api/attendance/records', {
      session_id: sessionBId,
      enrollment_id: enrollmentAId,
      status: 'Present'
    }, teacherAToken);
    assert(resTAAttB.status === 403, 'Teacher A CANNOT mark attendance in unassigned Session B (HTTP 403 Forbidden)', resTAAttB);

    // 3.13: Teacher B marks attendance for Student B in Session B
    const resTBAtt = await makeRequest('POST', '/api/attendance/records', {
      session_id: sessionBId,
      enrollment_id: enrollmentBId,
      status: 'Present'
    }, teacherBToken);
    assert(resTBAtt.status === 201, 'Teacher B can mark attendance in assigned Session B (HTTP 201)', resTBAtt);
    const attRecBId = resTBAtt.data?.data?.attendance_id;
    if (attRecBId) cleanup.attendanceRecordIds.push(attRecBId);

    // 3.14: Teacher A CANNOT view or update Attendance Record B (Session B) -> HTTP 403
    const resTAGetAttB = await makeRequest('GET', `/api/attendance/records/${attRecBId}`, null, teacherAToken);
    assert(resTAGetAttB.status === 403, 'Teacher A CANNOT view Attendance Record B from unassigned session (HTTP 403 Forbidden)', resTAGetAttB);

    const resTAUpdateAttB = await makeRequest('PUT', `/api/attendance/records/${attRecBId}`, { status: 'Absent' }, teacherAToken);
    assert(resTAUpdateAttB.status === 403, 'Teacher A CANNOT update Attendance Record B from unassigned session (HTTP 403 Forbidden)', resTAUpdateAttB);

    // 3.15: Teacher A CANNOT view Session B attendance records -> HTTP 403
    const resTASessBRecs = await makeRequest('GET', `/api/attendance/records/session/${sessionBId}`, null, teacherAToken);
    assert(resTASessBRecs.status === 403, 'Teacher A CANNOT view records for unassigned Session B (HTTP 403 Forbidden)', resTASessBRecs);

    // 3.16: Teacher A can view Offering A class performance & class attendance
    const resTAPerfA = await makeRequest('GET', `/api/performance/semester-subject/${offeringAId}`, null, teacherAToken);
    assert(resTAPerfA.status === 200, 'Teacher A can view class performance for assigned Offering A (HTTP 200)', resTAPerfA);

    const resTAAttPerfA = await makeRequest('GET', `/api/attendance/analytics/semester-subject/${offeringAId}`, null, teacherAToken);
    assert(resTAAttPerfA.status === 200, 'Teacher A can view class attendance analytics for assigned Offering A (HTTP 200)', resTAAttPerfA);

    // 3.17: Teacher A CANNOT view Offering B class performance & class attendance -> HTTP 403
    const resTAPerfB = await makeRequest('GET', `/api/performance/semester-subject/${offeringBId}`, null, teacherAToken);
    assert(resTAPerfB.status === 403, 'Teacher A CANNOT view class performance for unassigned Offering B (HTTP 403 Forbidden)', resTAPerfB);

    const resTAAttPerfB = await makeRequest('GET', `/api/attendance/analytics/semester-subject/${offeringBId}`, null, teacherAToken);
    assert(resTAAttPerfB.status === 403, 'Teacher A CANNOT view class attendance analytics for unassigned Offering B (HTTP 403 Forbidden)', resTAAttPerfB);

    // 3.18: Teacher CANNOT delete students or academic structures -> HTTP 403
    const resTADelStu = await makeRequest('DELETE', `/api/students/${studentAId}`, null, teacherAToken);
    assert(resTADelStu.status === 403, 'Teacher CANNOT delete students (HTTP 403 Forbidden)', resTADelStu);

    const resTADelSem = await makeRequest('DELETE', `/api/semesters/${semId}`, null, teacherAToken);
    assert(resTADelSem.status === 403, 'Teacher CANNOT delete semesters (HTTP 403 Forbidden)', resTADelSem);

    // -------------------------------------------------------------------------
    // SUITE 4: STUDENT ISOLATION & RECORD-LEVEL ACCESS
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 4: Student Isolation & Record-Level Access ---');

    // 4.1: Student A can view own profile
    const resSAProfile = await makeRequest('GET', `/api/students/${studentAId}`, null, studentAToken);
    assert(resSAProfile.status === 200 && resSAProfile.data?.data?.student_id === studentAId,
      'Student A can view own profile (HTTP 200)', resSAProfile);

    // 4.2: Student A CANNOT view Student B profile (URL tamper attack) -> HTTP 403
    const resSAProfileB = await makeRequest('GET', `/api/students/${studentBId}`, null, studentAToken);
    assert(resSAProfileB.status === 403,
      'Student A CANNOT view Student B profile (HTTP 403 Forbidden)', resSAProfileB);

    // 4.3: Student A can view own enrollments
    const resSAEnr = await makeRequest('GET', `/api/enrollments/student/${studentAId}`, null, studentAToken);
    assert(resSAEnr.status === 200, 'Student A can view own enrollments (HTTP 200)', resSAEnr);

    // 4.4: Student A CANNOT view Student B enrollments -> HTTP 403
    const resSAEnrB = await makeRequest('GET', `/api/enrollments/student/${studentBId}`, null, studentAToken);
    assert(resSAEnrB.status === 403, 'Student A CANNOT view Student B enrollments (HTTP 403 Forbidden)', resSAEnrB);

    // 4.5: Student A can view own marks
    const resSAMarks = await makeRequest('GET', `/api/marks/student/${studentAId}`, null, studentAToken);
    assert(resSAMarks.status === 200, 'Student A can view own marks (HTTP 200)', resSAMarks);

    // 4.6: Student A CANNOT view Student B marks -> HTTP 403
    const resSAMarksB = await makeRequest('GET', `/api/marks/student/${studentBId}`, null, studentAToken);
    assert(resSAMarksB.status === 403, 'Student A CANNOT view Student B marks (HTTP 403 Forbidden)', resSAMarksB);

    // 4.7: Student A can view own mark item (markAId)
    const resSAMarkItem = await makeRequest('GET', `/api/marks/${markAId}`, null, studentAToken);
    assert(resSAMarkItem.status === 200 && resSAMarkItem.data?.data?.mark_id === markAId,
      'Student A can view own mark record by ID (HTTP 200)', resSAMarkItem);

    // 4.8: Student A CANNOT view Student B mark item (markBId) -> HTTP 403
    const resSAMarkItemB = await makeRequest('GET', `/api/marks/${markBId}`, null, studentAToken);
    assert(resSAMarkItemB.status === 403,
      'Student A CANNOT view Student B mark record by ID (HTTP 403 Forbidden)', resSAMarkItemB);

    // 4.9: Student A can view own attendance records
    const resSAAtt = await makeRequest('GET', `/api/attendance/records/student/${studentAId}`, null, studentAToken);
    assert(resSAAtt.status === 200, 'Student A can view own attendance records (HTTP 200)', resSAAtt);

    // 4.10: Student A CANNOT view Student B attendance records -> HTTP 403
    const resSAAttB = await makeRequest('GET', `/api/attendance/records/student/${studentBId}`, null, studentAToken);
    assert(resSAAttB.status === 403, 'Student A CANNOT view Student B attendance records (HTTP 403 Forbidden)', resSAAttB);

    // 4.11: Student A can view own attendance item (attRecAId)
    const resSAAttItem = await makeRequest('GET', `/api/attendance/records/${attRecAId}`, null, studentAToken);
    assert(resSAAttItem.status === 200 && resSAAttItem.data?.data?.attendance_id === attRecAId,
      'Student A can view own attendance record by ID (HTTP 200)', resSAAttItem);

    // 4.12: Student A CANNOT view Student B attendance item (attRecBId) -> HTTP 403
    const resSAAttItemB = await makeRequest('GET', `/api/attendance/records/${attRecBId}`, null, studentAToken);
    assert(resSAAttItemB.status === 403,
      'Student A CANNOT view Student B attendance record by ID (HTTP 403 Forbidden)', resSAAttItemB);

    // 4.13: Student A can view own overall performance
    const resSAPerf = await makeRequest('GET', `/api/performance/student/${studentAId}/overall`, null, studentAToken);
    assert(resSAPerf.status === 200, 'Student A can view own overall performance (HTTP 200)', resSAPerf);

    // 4.14: Student A CANNOT view Student B overall performance -> HTTP 403
    const resSAPerfB = await makeRequest('GET', `/api/performance/student/${studentBId}/overall`, null, studentAToken);
    assert(resSAPerfB.status === 403, 'Student A CANNOT view Student B overall performance (HTTP 403 Forbidden)', resSAPerfB);

    // 4.15: Student A can view own overall attendance analytics
    const resSAAttAn = await makeRequest('GET', `/api/attendance/analytics/student/${studentAId}/overall`, null, studentAToken);
    assert(resSAAttAn.status === 200, 'Student A can view own overall attendance analytics (HTTP 200)', resSAAttAn);

    // 4.16: Student A CANNOT view Student B overall attendance analytics -> HTTP 403
    const resSAAttAnB = await makeRequest('GET', `/api/attendance/analytics/student/${studentBId}/overall`, null, studentAToken);
    assert(resSAAttAnB.status === 403, 'Student A CANNOT view Student B overall attendance analytics (HTTP 403 Forbidden)', resSAAttAnB);

    // 4.17: Student CANNOT perform write operations on any academic entity -> HTTP 403
    const resSACreateStu = await makeRequest('POST', '/api/students', {
      roll_number: 'STU_HACK_999',
      first_name: 'Hacker',
      last_name: 'Student',
      email: 'hacker@univ.edu',
      gender: 'Male',
      admission_date: '2026-01-01'
    }, studentAToken);
    assert(resSACreateStu.status === 403, 'Student CANNOT create student (HTTP 403 Forbidden)', resSACreateStu);

    const resSACreateAssess = await makeRequest('POST', '/api/assessments', {
      semester_subject_id: offeringAId,
      assessment_name: 'Student Quiz',
      assessment_type: 'Quiz',
      max_marks: 50,
      weightage_percentage: 20
    }, studentAToken);
    assert(resSACreateAssess.status === 403, 'Student CANNOT create assessment (HTTP 403 Forbidden)', resSACreateAssess);

    const resSACreateMark = await makeRequest('POST', '/api/marks', {
      assessment_id: assessAId,
      enrollment_id: enrollmentAId,
      marks_obtained: 50.00
    }, studentAToken);
    assert(resSACreateMark.status === 403, 'Student CANNOT enter marks (HTTP 403 Forbidden)', resSACreateMark);

    const resSACreateSess = await makeRequest('POST', '/api/attendance/sessions', {
      semester_subject_id: offeringAId,
      session_date: '2026-03-01',
      session_time: '10:00:00'
    }, studentAToken);
    assert(resSACreateSess.status === 403, 'Student CANNOT create attendance session (HTTP 403 Forbidden)', resSACreateSess);

    const resSACreateAttRec = await makeRequest('POST', '/api/attendance/records', {
      session_id: sessionAId,
      enrollment_id: enrollmentAId,
      status: 'Present'
    }, studentAToken);
    assert(resSACreateAttRec.status === 403, 'Student CANNOT mark attendance (HTTP 403 Forbidden)', resSACreateAttRec);

    const resSAUpdateMark = await makeRequest('PUT', `/api/marks/${markAId}`, { marks_obtained: 50.00 }, studentAToken);
    assert(resSAUpdateMark.status === 403, 'Student CANNOT update marks (HTTP 403 Forbidden)', resSAUpdateMark);

    const resSAUpdateAtt = await makeRequest('PUT', `/api/attendance/records/${attRecAId}`, { status: 'Excused' }, studentAToken);
    assert(resSAUpdateAtt.status === 403, 'Student CANNOT update attendance records (HTTP 403 Forbidden)', resSAUpdateAtt);

    // -------------------------------------------------------------------------
    // SUITE 5: TARGETED SECURITY AUDIT & HARDENING TESTS (TASK 6)
    // -------------------------------------------------------------------------
    console.log('\n--- SUITE 5: Targeted Security Audit & Hardening Tests (Task 6) ---');

    // Setup Semester 2 and Student C (enrolled only in Semester 2, where Teacher A has no offerings)
    const [sem2Res] = await pool.query(
      `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) 
       VALUES (?, 2, 'Spring RBAC 2026', '2026-07-01', '2026-12-31')`,
      [yearId]
    );
    const sem2Id = sem2Res.insertId;
    cleanup.semesterIds.push(sem2Id);

    const [stuCRes] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, phone, date_of_birth, gender, admission_date, status)
       VALUES ('ROLL_RBAC_C', 'Student', 'Charlie', 'student.c@rbac.edu', '9855555555', '2004-03-03', 'Other', '2026-01-01', 'Active')`
    );
    const studentCId = stuCRes.insertId;
    cleanup.studentIds.push(studentCId);

    const [enrCRes] = await pool.query(
      `INSERT INTO student_semesters (student_id, semester_id, enrollment_status, enrollment_date) VALUES (?, ?, 'Enrolled', '2026-07-01')`,
      [studentCId, sem2Id]
    );
    const enrollmentCId = enrCRes.insertId;
    cleanup.enrollmentIds.push(enrollmentCId);

    // Setup Assessment A2 (under Offering A, taught by Teacher A, with 0 marks)
    const [assA2Res] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage)
       VALUES (?, 'Teacher A Deletable Assessment', 'Assignment', 30.00, 15.00)`,
      [offeringAId]
    );
    const assessA2Id = assA2Res.insertId;
    cleanup.assessmentIds.push(assessA2Id);

    // 5.1: Teacher accessing another teacher's assessment by changing its ID
    const secT1 = await makeRequest('GET', `/api/assessments/${assessBId}`, null, teacherAToken);
    assert(secT1.status === 403, 'Teacher A accessing Teacher B assessment by ID returns HTTP 403 Forbidden', secT1);

    const secT2 = await makeRequest('PUT', `/api/assessments/${assessBId}`, { assessment_name: 'Hacked Assessment' }, teacherAToken);
    assert(secT2.status === 403, 'Teacher A modifying Teacher B assessment by ID returns HTTP 403 Forbidden', secT2);

    const secT3 = await makeRequest('GET', `/api/assessments/semester-subject/${offeringBId}`, null, teacherAToken);
    assert(secT3.status === 403, 'Teacher A accessing assessments by unassigned semester-subject ID returns HTTP 403 Forbidden', secT3);

    // 5.2: Teacher accessing another teacher's attendance session
    const secT4 = await makeRequest('GET', `/api/attendance/sessions/${sessionBId}`, null, teacherAToken);
    assert(secT4.status === 403, 'Teacher A accessing Teacher B attendance session by ID returns HTTP 403 Forbidden', secT4);

    const secT5 = await makeRequest('PUT', `/api/attendance/sessions/${sessionBId}`, { topic_covered: 'Unauthorized Topic' }, teacherAToken);
    assert(secT5.status === 403, 'Teacher A modifying Teacher B attendance session returns HTTP 403 Forbidden', secT5);

    const secT6 = await makeRequest('GET', `/api/attendance/sessions/semester-subject/${offeringBId}`, null, teacherAToken);
    assert(secT6.status === 403, 'Teacher A accessing sessions for unassigned semester-subject ID returns HTTP 403 Forbidden', secT6);

    const secT7 = await makeRequest('PUT', `/api/attendance/sessions/${sessionAId}`, { semester_subject_id: offeringBId }, teacherAToken);
    assert(secT7.status === 403, 'Teacher A reassigning session to Teacher B offering returns HTTP 403 Forbidden', secT7);

    // 5.3: Teacher modifying marks for an enrollment outside their offering
    const secT8 = await makeRequest('POST', '/api/marks', {
      assessment_id: assessAId,
      enrollment_id: enrollmentCId,
      marks_obtained: 35.00
    }, teacherAToken);
    assert(secT8.status === 403, 'Teacher A entering marks for cross-semester enrollment returns HTTP 403 Forbidden', secT8);

    const secT9 = await makeRequest('PUT', `/api/marks/${markBId}`, { marks_obtained: 10.00 }, teacherAToken);
    assert(secT9.status === 403, 'Teacher A modifying marks for Teacher B offering returns HTTP 403 Forbidden', secT9);

    // 5.4: Teacher accessing a student from an unrelated semester
    const secT10 = await makeRequest('GET', `/api/students/${studentCId}`, null, teacherAToken);
    assert(secT10.status === 403, 'Teacher A accessing student C from unrelated semester returns HTTP 403 Forbidden', secT10);

    const secT11 = await makeRequest('GET', `/api/marks/student/${studentCId}`, null, teacherAToken);
    assert(secT11.status === 403, 'Teacher A accessing marks of student C from unrelated semester returns HTTP 403 Forbidden', secT11);

    const secT12 = await makeRequest('GET', `/api/attendance/records/student/${studentCId}`, null, teacherAToken);
    assert(secT12.status === 403, 'Teacher A accessing attendance of student C from unrelated semester returns HTTP 403 Forbidden', secT12);

    const secT13 = await makeRequest('GET', `/api/performance/student/${studentCId}/semester/${sem2Id}`, null, teacherAToken);
    assert(secT13.status === 403, 'Teacher A accessing performance of student C from unassigned semester returns HTTP 403 Forbidden', secT13);

    // 5.5: Teacher attempting unauthorized DELETE operations
    const secT14 = await makeRequest('DELETE', `/api/assessments/${assessBId}`, null, teacherAToken);
    assert(secT14.status === 403, 'Teacher A deleting Teacher B assessment returns HTTP 403 Forbidden', secT14);

    const secT15 = await makeRequest('DELETE', `/api/students/${studentAId}`, null, teacherAToken);
    assert(secT15.status === 403, 'Teacher A deleting student returns HTTP 403 Forbidden', secT15);

    const secT16 = await makeRequest('DELETE', `/api/marks/${markAId}`, null, teacherAToken);
    assert(secT16.status === 403, 'Teacher A deleting marks record returns HTTP 403 Forbidden', secT16);

    const secT17 = await makeRequest('DELETE', `/api/attendance/sessions/${sessionAId}`, null, teacherAToken);
    assert(secT17.status === 403, 'Teacher A deleting attendance session returns HTTP 403 Forbidden', secT17);

    const secT18 = await makeRequest('DELETE', `/api/attendance/records/${attRecAId}`, null, teacherAToken);
    assert(secT18.status === 403, 'Teacher A deleting attendance record returns HTTP 403 Forbidden', secT18);

    const secT19 = await makeRequest('DELETE', `/api/enrollments/${enrollmentAId}`, null, teacherAToken);
    assert(secT19.status === 403, 'Teacher A deleting student enrollment returns HTTP 403 Forbidden', secT19);

    const secT20 = await makeRequest('DELETE', `/api/academic-years/${yearId}`, null, teacherAToken);
    assert(secT20.status === 403, 'Teacher A deleting academic year returns HTTP 403 Forbidden', secT20);

    const secT21 = await makeRequest('DELETE', `/api/subjects/${subjectAId}`, null, teacherAToken);
    assert(secT21.status === 403, 'Teacher A deleting subject returns HTTP 403 Forbidden', secT21);

    const secT22 = await makeRequest('DELETE', `/api/semester-subjects/${offeringAId}`, null, teacherAToken);
    assert(secT22.status === 403, 'Teacher A deleting semester-subject offering returns HTTP 403 Forbidden', secT22);

    // Authorized Teacher Delete: Teacher A CAN delete their own assessment with 0 marks
    const secT23 = await makeRequest('DELETE', `/api/assessments/${assessA2Id}`, null, teacherAToken);
    assert(secT23.status === 200, 'Teacher A successfully deletes own assessment with 0 marks (HTTP 200)', secT23);

    // 5.6: Student changing student_id in URL, query, and request body
    const secS1 = await makeRequest('GET', `/api/students/${studentBId}`, null, studentAToken);
    assert(secS1.status === 403, 'Student A changing student_id in URL (/api/students/:id) returns HTTP 403 Forbidden', secS1);

    const secS2 = await makeRequest('GET', `/api/enrollments/student/${studentBId}`, null, studentAToken);
    assert(secS2.status === 403, 'Student A changing student_id in URL (/api/enrollments/student/:id) returns HTTP 403 Forbidden', secS2);

    const secS3 = await makeRequest('GET', `/api/marks/student/${studentBId}`, null, studentAToken);
    assert(secS3.status === 403, 'Student A changing student_id in URL (/api/marks/student/:id) returns HTTP 403 Forbidden', secS3);

    const secS4 = await makeRequest('GET', `/api/marks?student_id=${studentBId}`, null, studentAToken);
    const hasStudentBMark = Array.isArray(secS4.data?.data) && secS4.data.data.some(m => m.student_id === studentBId);
    assert(secS4.status === 200 && !hasStudentBMark, 'Student A querying /api/marks?student_id=B never returns Student B marks', secS4);

    const secS5 = await makeRequest('GET', `/api/attendance/records?student_id=${studentBId}`, null, studentAToken);
    const hasStudentBAtt = Array.isArray(secS5.data?.data) && secS5.data.data.some(r => r.student_id === studentBId);
    assert(secS5.status === 200 && !hasStudentBAtt, 'Student A querying /api/attendance/records?student_id=B never returns Student B records', secS5);

    const secS6 = await makeRequest('GET', `/api/enrollments?student_id=${studentBId}`, null, studentAToken);
    const hasStudentBEnr = Array.isArray(secS6.data?.data) && secS6.data.data.some(e => e.student_id === studentBId);
    assert(secS6.status === 200 && !hasStudentBEnr, 'Student A querying /api/enrollments?student_id=B never returns Student B enrollments', secS6);

    const secS7 = await makeRequest('POST', '/api/marks', {
      assessment_id: assessAId,
      enrollment_id: enrollmentBId,
      student_id: studentBId,
      marks_obtained: 50.00
    }, studentAToken);
    assert(secS7.status === 403, 'Student A body student_id tampering on marks returns HTTP 403 Forbidden', secS7);

    // 5.7: Student accessing another student's overall and semester performance
    const secS8 = await makeRequest('GET', `/api/performance/student/${studentBId}/overall`, null, studentAToken);
    assert(secS8.status === 403, 'Student A accessing Student B overall performance returns HTTP 403 Forbidden', secS8);

    const secS9 = await makeRequest('GET', `/api/performance/student/${studentBId}/semester/${semId}`, null, studentAToken);
    assert(secS9.status === 403, 'Student A accessing Student B semester performance returns HTTP 403 Forbidden', secS9);

    const secS10 = await makeRequest('GET', `/api/attendance/analytics/student/${studentBId}/overall`, null, studentAToken);
    assert(secS10.status === 403, 'Student A accessing Student B overall attendance returns HTTP 403 Forbidden', secS10);

    const secS11 = await makeRequest('GET', `/api/attendance/analytics/student/${studentBId}/semester/${semId}`, null, studentAToken);
    assert(secS11.status === 403, 'Student A accessing Student B semester attendance returns HTTP 403 Forbidden', secS11);

    // Student accessing unenrolled assessment / session by ID
    const [uStudentCRes] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES ('student.c@rbac.edu', ?, 'Student', ?, 1, 1)`,
      [defaultPwdHash, studentCId]
    );
    cleanup.userIds.push(uStudentCRes.insertId);
    const studentCToken = generateToken({ user_id: uStudentCRes.insertId, role: 'Student', token_version: 1 });

    const secS12 = await makeRequest('GET', `/api/assessments/${assessAId}`, null, studentCToken);
    assert(secS12.status === 403, 'Student C accessing unenrolled assessment returns HTTP 403 Forbidden', secS12);

    const secS13 = await makeRequest('GET', `/api/attendance/sessions/${sessionAId}`, null, studentCToken);
    assert(secS13.status === 403, 'Student C accessing unenrolled attendance session returns HTTP 403 Forbidden', secS13);

    // 5.8: Student attempting bulk academic-data modifications / unauthorized writes
    const secS14 = await makeRequest('POST', '/api/academic-years', { year_name: 'HACK_YEAR', start_date: '2026-01-01', end_date: '2026-12-31' }, studentAToken);
    assert(secS14.status === 403, 'Student attempting POST /api/academic-years returns HTTP 403 Forbidden', secS14);

    const secS15 = await makeRequest('POST', '/api/semesters', { academic_year_id: yearId, semester_number: 3, term_name: 'Hack Sem', start_date: '2026-01-01', end_date: '2026-06-01' }, studentAToken);
    assert(secS15.status === 403, 'Student attempting POST /api/semesters returns HTTP 403 Forbidden', secS15);

    const secS16 = await makeRequest('POST', '/api/subjects', { subject_code: 'HACK_101', subject_name: 'Hacking', credits: 3.0, department: 'CS' }, studentAToken);
    assert(secS16.status === 403, 'Student attempting POST /api/subjects returns HTTP 403 Forbidden', secS16);

    const secS17 = await makeRequest('POST', '/api/semester-subjects', { semester_id: semId, subject_id: subjectAId }, studentAToken);
    assert(secS17.status === 403, 'Student attempting POST /api/semester-subjects returns HTTP 403 Forbidden', secS17);

    const secS18 = await makeRequest('POST', '/api/enrollments', { student_id: studentBId, semester_id: semId, enrollment_status: 'Enrolled' }, studentAToken);
    assert(secS18.status === 403, 'Student attempting POST /api/enrollments returns HTTP 403 Forbidden', secS18);

    const secS19 = await makeRequest('PUT', `/api/students/${studentBId}`, { first_name: 'Tampered' }, studentAToken);
    assert(secS19.status === 403, 'Student attempting PUT /api/students/:id returns HTTP 403 Forbidden', secS19);

    const secS20 = await makeRequest('DELETE', `/api/students/${studentBId}`, null, studentAToken);
    assert(secS20.status === 403, 'Student attempting DELETE /api/students/:id returns HTTP 403 Forbidden', secS20);

    // 5.9: Unauthorized requests causing zero database changes
    const [markBefore] = await pool.query('SELECT marks_obtained FROM marks WHERE mark_id = ?', [markBId]);
    await makeRequest('PUT', `/api/marks/${markBId}`, { marks_obtained: 1.00 }, teacherAToken);
    await makeRequest('PUT', `/api/marks/${markBId}`, { marks_obtained: 1.00 }, studentAToken);
    const [markAfter] = await pool.query('SELECT marks_obtained FROM marks WHERE mark_id = ?', [markBId]);
    assert(Number(markBefore[0].marks_obtained) === Number(markAfter[0].marks_obtained),
      'Unauthorized PUT /api/marks caused ZERO changes to database marks table');

    const [attBefore] = await pool.query('SELECT status FROM attendance_records WHERE attendance_id = ?', [attRecBId]);
    await makeRequest('PUT', `/api/attendance/records/${attRecBId}`, { status: 'Absent' }, teacherAToken);
    await makeRequest('PUT', `/api/attendance/records/${attRecBId}`, { status: 'Absent' }, studentAToken);
    const [attAfter] = await pool.query('SELECT status FROM attendance_records WHERE attendance_id = ?', [attRecBId]);
    assert(attBefore[0].status === attAfter[0].status,
      'Unauthorized PUT /api/attendance/records caused ZERO changes to database attendance table');

  } catch (error) {
    console.error('RBAC Test Suite Exception:', error);
  } finally {
    // -------------------------------------------------------------------------
    // CLEANUP & TEARDOWN
    // -------------------------------------------------------------------------
    console.log('\n--- CLEANUP & TEARDOWN ---');
    console.log('[*] Cleaning up temporary RBAC test fixtures...');

    for (const id of cleanup.markIds) {
      await pool.query('DELETE FROM marks WHERE mark_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.attendanceRecordIds) {
      await pool.query('DELETE FROM attendance_records WHERE attendance_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.assessmentIds) {
      await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.sessionIds) {
      await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.enrollmentIds) {
      await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.semSubIds) {
      await pool.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.teacherIds) {
      await pool.query('DELETE FROM teachers WHERE teacher_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.userIds) {
      await pool.query('DELETE FROM users WHERE user_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.studentIds) {
      await pool.query('DELETE FROM students WHERE student_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.subjectIds) {
      await pool.query('DELETE FROM subjects WHERE subject_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.semesterIds) {
      await pool.query('DELETE FROM semesters WHERE semester_id = ?', [id]).catch(() => {});
    }
    for (const id of cleanup.yearIds) {
      await pool.query('DELETE FROM academic_years WHERE year_id = ?', [id]).catch(() => {});
    }

    // Verify production admin account remains intact
    const [adminRows] = await pool.query(
      'SELECT user_id, email, role, is_active FROM users WHERE user_id = 1'
    );
    if (adminRows.length === 1 && adminRows[0].role === 'Admin' && adminRows[0].is_active === 1) {
      console.log('  [✓] Verified: Production Admin account (user_id: 1) remains 100% intact.');
    } else {
      console.error('  [!] WARNING: Production Admin account was modified or missing!');
    }

    // Cleanliness check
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

runRBACTests();
