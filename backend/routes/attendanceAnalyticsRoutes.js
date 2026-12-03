/**
 * Attendance Analytics Express Router
 * Defines REST endpoints for attendance percentages and low-attendance reports.
 */
const express = require('express');
const router = express.Router();
const {
  getStudentOverallAttendance,
  getStudentSemesterAttendance,
  getSubjectOfferingAttendance,
  getLowAttendanceStudents
} = require('../controllers/attendanceAnalyticsController');

const { validateId } = require('../middleware/attendanceValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all attendance analytics routes with authentication
router.use(authenticate);

// Low-attendance students (defaulters list below threshold)
router.route('/low-attendance')
  .get(authorize('Admin', 'Teacher'), getLowAttendanceStudents);

// Student overall attendance across all semesters
router.route('/student/:student_id/overall')
  .get(authorize('Admin', 'Student'), validateId('student_id'), getStudentOverallAttendance);

// Student semester attendance
router.route('/student/:student_id/semester/:semester_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('student_id'), validateId('semester_id'), getStudentSemesterAttendance);

// Semester subject class attendance
router.route('/semester-subject/:semester_subject_id')
  .get(authorize('Admin', 'Teacher'), validateId('semester_subject_id'), getSubjectOfferingAttendance);

module.exports = router;
