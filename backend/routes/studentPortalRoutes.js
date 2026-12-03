/**
 * Student Portal Express Router
 * Mount point: /api/student
 * Strictly scoped to authenticated Student role using req.user.student_id.
 */
const express = require('express');
const router = express.Router();
const {
  getStudentOverview,
  getStudentCourses,
  getStudentMarks,
  getStudentAttendance,
  getStudentAnalytics,
  getStudentProfile
} = require('../controllers/studentPortalController');
const { authenticate, authorize } = require('../middleware/authMiddleware');

router.use(authenticate);
router.use(authorize('Student'));

router.get('/overview', getStudentOverview);
router.get('/courses', getStudentCourses);
router.get('/marks', getStudentMarks);
router.get('/attendance', getStudentAttendance);
router.get('/analytics', getStudentAnalytics);
router.get('/profile', getStudentProfile);

module.exports = router;
