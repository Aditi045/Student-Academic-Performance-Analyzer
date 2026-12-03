/**
 * Student Express Router
 * Defines REST endpoints for Student management.
 */
const express = require('express');
const router = express.Router();
const {
  createStudent,
  getAllStudents,
  getUnlinkedStudentUsers,
  getStudentById,
  updateStudent,
  deleteStudent
} = require('../controllers/studentController');

const {
  validateCreateStudent,
  validateUpdateStudent,
  validateStudentId
} = require('../middleware/studentValidator');
const { authenticate, authorize } = require('../middleware/authMiddleware');

// Protect all student routes with authentication
router.use(authenticate);

// Student Collection Endpoints
router.route('/')
  .get(authorize('Admin', 'Teacher'), getAllStudents)
  .post(authorize('Admin'), validateCreateStudent, createStudent);

// Auxiliary endpoint for unlinked student user accounts
router.get('/unlinked-users', authorize('Admin'), getUnlinkedStudentUsers);

// Student Item Endpoints by ID
router.route('/:id')
  .get(authorize('Admin', 'Teacher', 'Student'), validateStudentId, getStudentById)
  .put(authorize('Admin'), validateStudentId, validateUpdateStudent, updateStudent)
  .delete(authorize('Admin'), validateStudentId, deleteStudent);

module.exports = router;
