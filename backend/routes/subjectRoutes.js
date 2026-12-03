/**
 * Subject Router
 * Mount point: /api/subjects
 */
const express = require('express');
const router = express.Router();
const {
  createSubject,
  getAllSubjects,
  getSubjectById,
  updateSubject,
  deleteSubject
} = require('../controllers/subjectController');

const {
  validateId,
  validateCreateSubject,
  validateUpdateSubject
} = require('../middleware/academicValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all subject routes with authentication
router.use(authenticate);

router.route('/')
  .get(getAllSubjects)
  .post(authorize('Admin'), validateCreateSubject, createSubject);

router.route('/:id')
  .get(validateId('id'), getSubjectById)
  .put(authorize('Admin'), validateId('id'), validateUpdateSubject, updateSubject)
  .delete(authorize('Admin'), validateId('id'), deleteSubject);

module.exports = router;
