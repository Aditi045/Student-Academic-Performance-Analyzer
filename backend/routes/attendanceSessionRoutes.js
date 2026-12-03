/**
 * Attendance Session Express Router
 * Defines REST endpoints for managing attendance sessions.
 */
const express = require('express');
const router = express.Router();
const {
  createSession,
  getAllSessions,
  getSessionById,
  getSessionsBySemesterSubject,
  updateSession,
  deleteSession
} = require('../controllers/attendanceSessionController');

const {
  validateId,
  validateCreateSession,
  validateUpdateSession
} = require('../middleware/attendanceValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all attendance session routes with authentication
router.use(authenticate);

// Collection Endpoints
router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllSessions)
  .post(authorize('Admin', 'Teacher'), validateCreateSession, createSession);

// Filter by semester subject offering
router.route('/semester-subject/:semester_subject_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('semester_subject_id'), getSessionsBySemesterSubject);

// Item Endpoints by ID
router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getSessionById)
  .put(authorize('Admin', 'Teacher'), validateId('id'), validateUpdateSession, updateSession)
  .delete(authorize('Admin'), validateId('id'), deleteSession);

module.exports = router;
