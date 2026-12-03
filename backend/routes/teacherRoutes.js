/**
 * Teacher Router
 * Mount point: /api/teachers
 * All endpoints are strictly restricted to Admin role.
 */

const express = require('express');
const router = express.Router();

const {
  getAllTeachers,
  getUnlinkedTeacherUsers,
  getTeacherById,
  createTeacher,
  updateTeacher,
  deleteTeacher
} = require('../controllers/teacherController');

const {
  validateId,
  validateCreateTeacher,
  validateUpdateTeacher
} = require('../middleware/teacherValidator');

const { authenticate, authorize } = require('../middleware/authMiddleware');

// Enforce authentication & Admin RBAC on all teacher management endpoints
router.use(authenticate);
router.use(authorize('Admin'));

// Collection endpoints
router.route('/')
  .get(getAllTeachers)
  .post(validateCreateTeacher, createTeacher);

// Auxiliary endpoint for unlinked faculty user accounts
router.get('/unlinked-users', getUnlinkedTeacherUsers);

// Individual teacher item endpoints
router.route('/:id')
  .get(validateId('id'), getTeacherById)
  .put(validateId('id'), validateUpdateTeacher, updateTeacher)
  .delete(validateId('id'), deleteTeacher);

module.exports = router;
