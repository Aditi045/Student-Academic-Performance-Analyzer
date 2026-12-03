/**
 * Semester Router
 * Mount point: /api/semesters
 */
const express = require('express');
const router = express.Router();
const {
  createSemester,
  getAllSemesters,
  getSemesterById,
  updateSemester,
  deleteSemester
} = require('../controllers/semesterController');

const {
  validateId,
  validateCreateSemester,
  validateUpdateSemester
} = require('../middleware/academicValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all semester routes with authentication
router.use(authenticate);

router.route('/')
  .get(getAllSemesters)
  .post(authorize('Admin'), validateCreateSemester, createSemester);

router.route('/:id')
  .get(validateId('id'), getSemesterById)
  .put(authorize('Admin'), validateId('id'), validateUpdateSemester, updateSemester)
  .delete(authorize('Admin'), validateId('id'), deleteSemester);

module.exports = router;
