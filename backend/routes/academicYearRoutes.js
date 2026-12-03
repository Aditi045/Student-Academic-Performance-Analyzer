/**
 * Academic Year Router
 * Mount point: /api/academic-years
 */
const express = require('express');
const router = express.Router();
const {
  createAcademicYear,
  getAllAcademicYears,
  getAcademicYearById,
  updateAcademicYear,
  deleteAcademicYear
} = require('../controllers/academicYearController');

const {
  validateId,
  validateCreateAcademicYear,
  validateUpdateAcademicYear
} = require('../middleware/academicValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all academic year routes with authentication
router.use(authenticate);

router.route('/')
  .get(getAllAcademicYears)
  .post(authorize('Admin'), validateCreateAcademicYear, createAcademicYear);

router.route('/:id')
  .get(validateId('id'), getAcademicYearById)
  .put(authorize('Admin'), validateId('id'), validateUpdateAcademicYear, updateAcademicYear)
  .delete(authorize('Admin'), validateId('id'), deleteAcademicYear);

module.exports = router;
