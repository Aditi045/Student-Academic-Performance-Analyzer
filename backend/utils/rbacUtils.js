/**
 * Role-Based Access Control (RBAC) & Record-Level Authorization Utilities
 * Phase 6: Authentication & Role-Based Access Control
 *
 * Implements strict, database-backed record ownership & isolation checks:
 * 1. Student isolation (strictly bound to req.user.student_id)
 * 2. Teacher isolation (bound to assigned semester_subjects offerings)
 * 3. Cross-semester protection (verifies semester binding between enrollment and offering)
 */

const { pool } = require('../config/db');

/**
 * Validates student data access permissions.
 * - Students can only access their own student_id.
 * - Teachers can only access students enrolled in a semester of an offering they teach.
 * - Admins have full access.
 */
async function checkStudentAccess(req, targetStudentId) {
  const targetId = parseInt(targetStudentId, 10);
  if (isNaN(targetId)) {
    return { allowed: false, status: 400, message: 'Invalid student ID.' };
  }

  // Admin has unconditional access
  if (req.user.role === 'Admin') {
    return { allowed: true };
  }

  // Student can strictly only access their own record
  if (req.user.role === 'Student') {
    if (req.user.student_id !== targetId) {
      return {
        allowed: false,
        status: 403,
        message: 'Forbidden: You are only permitted to access your own student records.'
      };
    }
    return { allowed: true };
  }

  // Teacher can only access students enrolled in offerings assigned to this teacher
  if (req.user.role === 'Teacher') {
    const [rows] = await pool.query(
      `SELECT 1 
       FROM student_semesters ss
       JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
       WHERE ss.student_id = ? AND sub.teacher_id = ?
       LIMIT 1`,
      [targetId, req.user.teacher_id]
    );

    if (rows.length === 0) {
      return {
        allowed: false,
        status: 403,
        message: 'Forbidden: This student is not enrolled in any offerings assigned to you.'
      };
    }
    return { allowed: true };
  }

  return { allowed: false, status: 403, message: 'Forbidden: Insufficient permissions.' };
}

/**
 * Validates that a semester-subject offering is assigned to the teacher.
 */
async function checkTeacherOfferingAccess(teacherId, semesterSubjectId) {
  const offeringId = parseInt(semesterSubjectId, 10);
  if (isNaN(offeringId)) {
    return { allowed: false, status: 400, message: 'Invalid semester subject ID.' };
  }

  const [rows] = await pool.query(
    'SELECT semester_subject_id, semester_id, subject_id, teacher_id FROM semester_subjects WHERE semester_subject_id = ?',
    [offeringId]
  );

  if (rows.length === 0) {
    return { allowed: false, status: 404, message: 'Semester subject offering not found.' };
  }

  if (rows[0].teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: You are not assigned to teach this semester subject offering.'
    };
  }

  return { allowed: true, offering: rows[0] };
}

/**
 * Validates teacher authorization to create/enter marks:
 * 1. Assessment belongs to offering assigned to teacher.
 * 2. Target student enrollment matches the exact semester of that offering.
 */
async function checkTeacherMarksEntryAccess(teacherId, assessmentId, enrollmentId) {
  const [rows] = await pool.query(
    `SELECT 
       a.assessment_id, 
       ss.semester_subject_id, 
       ss.semester_id AS offering_semester_id, 
       ss.teacher_id,
       e.enrollment_id,
       e.student_id,
       e.semester_id AS enrollment_semester_id
     FROM assessments a
     JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
     JOIN student_semesters e ON e.enrollment_id = ?
     WHERE a.assessment_id = ?`,
    [enrollmentId, assessmentId]
  );

  if (rows.length === 0) {
    return {
      allowed: false,
      status: 404,
      message: 'Assessment or student enrollment record not found.'
    };
  }

  const record = rows[0];

  if (record.teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This assessment belongs to an offering not assigned to you.'
    };
  }

  if (record.offering_semester_id !== record.enrollment_semester_id) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: Student enrollment semester does not match the assessment offering semester.'
    };
  }

  return { allowed: true, context: record };
}

/**
 * Validates teacher authorization to record attendance:
 * 1. Session belongs to offering assigned to teacher.
 * 2. Target student enrollment matches the exact semester of that offering.
 */
async function checkTeacherAttendanceRecordAccess(teacherId, sessionId, enrollmentId) {
  const [rows] = await pool.query(
    `SELECT 
       s.session_id, 
       ss.semester_subject_id, 
       ss.semester_id AS offering_semester_id, 
       ss.teacher_id,
       e.enrollment_id,
       e.student_id,
       e.semester_id AS enrollment_semester_id
     FROM attendance_sessions s
     JOIN semester_subjects ss ON s.semester_subject_id = ss.semester_subject_id
     JOIN student_semesters e ON e.enrollment_id = ?
     WHERE s.session_id = ?`,
    [enrollmentId, sessionId]
  );

  if (rows.length === 0) {
    return {
      allowed: false,
      status: 404,
      message: 'Attendance session or student enrollment record not found.'
    };
  }

  const record = rows[0];

  if (record.teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This session belongs to an offering not assigned to you.'
    };
  }

  if (record.offering_semester_id !== record.enrollment_semester_id) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: Student enrollment semester does not match the attendance session offering semester.'
    };
  }

  return { allowed: true, context: record };
}

/**
 * Validates teacher authorization for an existing assessment.
 */
async function checkTeacherAssessmentAccess(teacherId, assessmentId) {
  const [rows] = await pool.query(
    `SELECT a.assessment_id, ss.semester_subject_id, ss.teacher_id
     FROM assessments a
     JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
     WHERE a.assessment_id = ?`,
    [assessmentId]
  );

  if (rows.length === 0) {
    return { allowed: false, status: 404, message: 'Assessment not found.' };
  }

  if (rows[0].teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This assessment belongs to an offering not assigned to you.'
    };
  }

  return { allowed: true, assessment: rows[0] };
}

/**
 * Validates teacher authorization for an existing attendance session.
 */
async function checkTeacherSessionAccess(teacherId, sessionId) {
  const [rows] = await pool.query(
    `SELECT s.session_id, ss.semester_subject_id, ss.teacher_id
     FROM attendance_sessions s
     JOIN semester_subjects ss ON s.semester_subject_id = ss.semester_subject_id
     WHERE s.session_id = ?`,
    [sessionId]
  );

  if (rows.length === 0) {
    return { allowed: false, status: 404, message: 'Attendance session not found.' };
  }

  if (rows[0].teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This attendance session belongs to an offering not assigned to you.'
    };
  }

  return { allowed: true, session: rows[0] };
}

/**
 * Validates teacher authorization for an existing mark item.
 */
async function checkTeacherMarkItemAccess(teacherId, markId) {
  const [rows] = await pool.query(
    `SELECT m.mark_id, a.assessment_id, ss.teacher_id, ss.semester_subject_id
     FROM marks m
     JOIN assessments a ON m.assessment_id = a.assessment_id
     JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
     WHERE m.mark_id = ?`,
    [markId]
  );

  if (rows.length === 0) {
    return { allowed: false, status: 404, message: 'Mark record not found.' };
  }

  if (rows[0].teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This mark record belongs to an offering not assigned to you.'
    };
  }

  return { allowed: true, mark: rows[0] };
}

/**
 * Validates teacher authorization for an existing attendance record item.
 */
async function checkTeacherAttendanceItemAccess(teacherId, attendanceId) {
  const [rows] = await pool.query(
    `SELECT r.attendance_id, s.session_id, ss.teacher_id, ss.semester_subject_id
     FROM attendance_records r
     JOIN attendance_sessions s ON r.session_id = s.session_id
     JOIN semester_subjects ss ON s.semester_subject_id = ss.semester_subject_id
     WHERE r.attendance_id = ?`,
    [attendanceId]
  );

  if (rows.length === 0) {
    return { allowed: false, status: 404, message: 'Attendance record not found.' };
  }

  if (rows[0].teacher_id !== Number(teacherId)) {
    return {
      allowed: false,
      status: 403,
      message: 'Forbidden: This attendance record belongs to an offering not assigned to you.'
    };
  }

  return { allowed: true, record: rows[0] };
}

module.exports = {
  checkStudentAccess,
  checkTeacherOfferingAccess,
  checkTeacherMarksEntryAccess,
  checkTeacherAttendanceRecordAccess,
  checkTeacherAssessmentAccess,
  checkTeacherSessionAccess,
  checkTeacherMarkItemAccess,
  checkTeacherAttendanceItemAccess
};
