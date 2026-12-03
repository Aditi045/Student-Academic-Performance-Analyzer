/**
 * Attendance Record Express Router
 * Defines REST endpoints for marking and querying student attendance.
 */
const express = require('express');
const router = express.Router();
const {
  markAttendance,
  bulkMarkAttendance,
  getAllRecords,
  getRecordById,
  getRecordsByStudent,
  getRecordsBySession,
  updateAttendance,
  deleteAttendance
} = require('../controllers/attendanceRecordController');

const {
  validateId,
  validateMarkAttendance,
  validateBulkMarkAttendance,
  validateUpdateAttendance
} = require('../middleware/attendanceValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all attendance record routes with authentication
router.use(authenticate);

// Collection Endpoints
router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllRecords)
  .post(authorize('Admin', 'Teacher'), validateMarkAttendance, markAttendance);

router.post('/bulk', authorize('Admin', 'Teacher'), validateBulkMarkAttendance, bulkMarkAttendance);

// Filter by student across all sessions
router.route('/student/:student_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('student_id'), getRecordsByStudent);

// Filter by session across all enrolled students (Admin and Teacher only)
router.route('/session/:session_id')
  .get(authorize('Admin', 'Teacher'), validateId('session_id'), getRecordsBySession);

// Item Endpoints by ID
router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getRecordById)
  .put(authorize('Admin', 'Teacher'), validateId('id'), validateUpdateAttendance, updateAttendance)
  .delete(authorize('Admin'), validateId('id'), deleteAttendance);

module.exports = router;
