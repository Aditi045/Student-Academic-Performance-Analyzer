/**
 * Enrollment Router
 * Mount point: /api/enrollments
 */
const express = require('express');
const router = express.Router();
const {
  enrollStudentInSemester,
  bulkEnrollStudents,
  getAllEnrollments,
  getEnrollmentById,
  getEnrollmentsByStudent,
  updateEnrollment,
  deleteEnrollment
} = require('../controllers/enrollmentController');

const {
  validateId,
  validateEnrollStudent,
  validateBulkEnrollStudents,
  validateUpdateEnrollment
} = require('../middleware/academicValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all enrollment routes with authentication
router.use(authenticate);

router.route('/')
  .get(authorize('Admin', 'Teacher', 'Student'), getAllEnrollments)
  .post(authorize('Admin'), validateEnrollStudent, enrollStudentInSemester);

router.post('/bulk', authorize('Admin'), validateBulkEnrollStudents, bulkEnrollStudents);

router.route('/student/:studentId')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('studentId'), getEnrollmentsByStudent);

router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateId('id'), getEnrollmentById)
  .put(authorize('Admin'), validateId('id'), validateUpdateEnrollment, updateEnrollment)
  .delete(authorize('Admin'), validateId('id'), deleteEnrollment);

module.exports = router;
