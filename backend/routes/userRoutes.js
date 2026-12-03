/**
 * Admin User Accounts & Role Assignment Routes
 * Phase 7.2 - Task 7
 *
 * Base URL: /api/users
 * Strictly Admin-only across every endpoint.
 */

const express = require('express');
const router = express.Router();

const userController = require('../controllers/userController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const {
  validateUserIdParam,
  validateCreateUser,
  validateUpdateUser,
  validateUpdateUserStatus,
  validateResetUserPassword
} = require('../middleware/userAccountValidator');

// Enforce Admin-only access on every route
router.use(authenticate, authorize('Admin'));

router.get('/', userController.getAllUsers);
router.get('/linkable-profiles', userController.getLinkableProfiles);
router.get('/:id', validateUserIdParam, userController.getUserById);
router.post('/', validateCreateUser, userController.createUser);
router.put('/:id', validateUserIdParam, validateUpdateUser, userController.updateUser);
router.patch('/:id/status', validateUserIdParam, validateUpdateUserStatus, userController.updateUserStatus);
router.post('/:id/reset-password', validateUserIdParam, validateResetUserPassword, userController.resetUserPassword);

module.exports = router;
