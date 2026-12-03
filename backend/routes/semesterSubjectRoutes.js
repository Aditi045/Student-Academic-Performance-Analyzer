/**
 * Semester Subject Router
 * Mount point: /api/semester-subjects
 */
const express = require('express');
const router = express.Router();
const {
  assignSubjectToSemester,
  getAllSemesterSubjects,
  getSemesterSubjectById,
  updateSemesterSubject,
  removeSemesterSubject
} = require('../controllers/semesterSubjectController');

const {
  validateId,
  validateAssignSemesterSubject,
  validateUpdateSemesterSubject
} = require('../middleware/academicValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all semester-subject routes with authentication
router.use(authenticate);

router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllSemesterSubjects)
  .post(authorize('Admin'), validateAssignSemesterSubject, assignSubjectToSemester);

router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getSemesterSubjectById)
  .put(authorize('Admin'), validateId('id'), validateUpdateSemesterSubject, updateSemesterSubject)
  .delete(authorize('Admin'), validateId('id'), removeSemesterSubject);

module.exports = router;
