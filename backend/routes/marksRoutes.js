/**
 * Marks Express Router
 * Defines REST endpoints for Student Marks management.
 */
const express = require('express');
const router = express.Router();
const {
  enterMarks,
  bulkEnterMarks,
  getAllMarks,
  getMarkById,
  getMarksByStudent,
  getMarksByAssessment,
  updateMarks,
  deleteMarks
} = require('../controllers/marksController');

const {
  validateId,
  validateEnterMarks,
  validateBulkEnterMarks,
  validateUpdateMarks
} = require('../middleware/assessmentMarksValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all marks routes with authentication
router.use(authenticate);

// Marks Collection Endpoints
router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllMarks)
  .post(authorize('Admin', 'Teacher'), validateEnterMarks, enterMarks);

router.post('/bulk', authorize('Admin', 'Teacher'), validateBulkEnterMarks, bulkEnterMarks);

// Filter Marks by Student across all semesters
router.route('/student/:student_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('student_id'), getMarksByStudent);

// Filter Marks by Assessment (Admin and Teacher only)
router.route('/assessment/:assessment_id')
  .get(authorize('Admin', 'Teacher'), validateId('assessment_id'), getMarksByAssessment);

// Marks Item Endpoints by ID
router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getMarkById)
  .put(authorize('Admin', 'Teacher'), validateId('id'), validateUpdateMarks, updateMarks)
  .delete(authorize('Admin'), validateId('id'), deleteMarks);

module.exports = router;
