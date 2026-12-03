/**
 * Performance Analytics Express Router
 * Defines REST endpoints for Student and Class Performance Analysis.
 */
const express = require('express');
const router = express.Router();
const {
  getStudentOverallPerformance,
  getStudentSemesterPerformance,
  getSubjectOfferingPerformance
} = require('../controllers/performanceController');

const { validateId } = require('../middleware/assessmentMarksValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all performance analytics routes with authentication
router.use(authenticate);

// Student Overall Performance
router.route('/student/:student_id/overall')
  .get(authorize('Admin', 'Student'), validateId('student_id'), getStudentOverallPerformance);

// Student Semester Performance
router.route('/student/:student_id/semester/:semester_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('student_id'), validateId('semester_id'), getStudentSemesterPerformance);

// Semester Subject Offering Class Performance
router.route('/semester-subject/:semester_subject_id')
  .get(authorize('Admin', 'Teacher'), validateId('semester_subject_id'), getSubjectOfferingPerformance);

module.exports = router;
