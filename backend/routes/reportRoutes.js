/**
 * Unified Reports & Analytics Express Router
 * Mount point: /api/reports
 * Enforces JWT authentication and role-based access control on every endpoint.
 */

const express = require('express');
const router = express.Router();

const {
  getReportFilters,
  getReportSettings,
  updateReportSettings,
  getOverviewReport,
  getAcademicPerformanceReport,
  getAttendanceReport,
  getEnrollmentReport,
  exportReportPdf,
  exportReportExcel
} = require('../controllers/reportController');

const { authenticate, authorize } = require('../middleware/authMiddleware');
const { validateReportFilters, validateThresholdUpdate } = require('../middleware/reportValidator');

router.use(authenticate);

// Filter options & settings
router.get('/filters', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, getReportFilters);
router.get('/settings', authorize('Admin', 'Teacher', 'Student'), getReportSettings);
router.put('/settings', authorize('Admin'), validateThresholdUpdate, updateReportSettings);

// Report categories
router.get('/overview', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, getOverviewReport);
router.get('/academic-performance', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, getAcademicPerformanceReport);
router.get('/attendance', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, getAttendanceReport);
router.get('/enrollment', authorize('Admin'), validateReportFilters, getEnrollmentReport);

// Binary file exports
router.get('/export/pdf', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, exportReportPdf);
router.get('/export/excel', authorize('Admin', 'Teacher', 'Student'), validateReportFilters, exportReportExcel);

module.exports = router;
