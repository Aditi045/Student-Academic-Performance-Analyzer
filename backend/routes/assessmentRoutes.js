/**
 * Assessment Express Router
 * Defines REST endpoints for Assessment management.
 */
const express = require('express');
const router = express.Router();
const {
  createAssessment,
  getAllAssessments,
  getAssessmentById,
  getAssessmentsBySemesterSubject,
  updateAssessment,
  deleteAssessment
} = require('../controllers/assessmentController');

const {
  validateId,
  validateCreateAssessment,
  validateUpdateAssessment
} = require('../middleware/assessmentMarksValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all assessment routes with authentication
router.use(authenticate);

// Assessment Collection Endpoints
router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllAssessments)
  .post(authorize('Admin', 'Teacher'), validateCreateAssessment, createAssessment);

// Filter assessments by semester subject offering
router.route('/semester-subject/:semester_subject_id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('semester_subject_id'), getAssessmentsBySemesterSubject);

// Assessment Item Endpoints by ID
router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getAssessmentById)
  .put(authorize('Admin', 'Teacher'), validateId('id'), validateUpdateAssessment, updateAssessment)
  .delete(authorize('Admin', 'Teacher'), validateId('id'), deleteAssessment);

module.exports = router;
