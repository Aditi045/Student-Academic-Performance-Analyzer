/**
 * Unified Reports & Analytics Controller
 * Phase 7.5 - Unified Reports & Analytics Module
 *
 * Mount point: /api/reports
 * Enforces strict JWT authentication, RBAC role authorization, and
 * SQL-level record ownership isolation across Admin, Teacher, and Student roles.
 */

const { pool } = require('../config/db');
const {
  getStoredAttendanceThreshold,
  resolveReportScope,
  fetchReportFiltersData,
  fetchOverviewReport,
  fetchAcademicPerformanceReport,
  fetchAttendanceReport,
  fetchEnrollmentReport
} = require('../utils/reportService');
const {
  buildReportPdfBuffer,
  buildReportExcelBuffer
} = require('../utils/reportExportUtils');

function handleScopeFailure(res, scope) {
  return res.status(scope.errorStatus).json({
    status: 'error',
    message: scope.errorMessage
  });
}

/**
 * @route   GET /api/reports/filters
 * @desc    Retrieve role-scoped filter options (AYs, semesters, subjects, offerings, assessments, students)
 * @access  Admin, Teacher, Student
 */
const getReportFilters = async (req, res) => {
  try {
    const scope = await resolveReportScope(req, req.reportFilters);
    if (scope.errorStatus) return handleScopeFailure(res, scope);

    const data = await fetchReportFiltersData(scope);
    return res.status(200).json({ status: 'success', data });
  } catch (error) {
    console.error('getReportFilters error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve report filter options.' });
  }
};

/**
 * @route   GET /api/reports/settings
 * @desc    Retrieve configurable reporting settings (attendance threshold percentage)
 * @access  Admin, Teacher, Student
 */
const getReportSettings = async (req, res) => {
  try {
    const stored = await getStoredAttendanceThreshold();
    return res.status(200).json({
      status: 'success',
      data: {
        attendance_threshold_percentage: stored.threshold,
        default_threshold_percentage: 75.00,
        updated_at: stored.updated_at,
        policy_note: 'Configurable institutional attendance threshold (default 75.00%; not presented as an official VIT policy).'
      }
    });
  } catch (error) {
    console.error('getReportSettings error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve reporting settings.' });
  }
};

/**
 * @route   PUT /api/reports/settings
 * @desc    Update configurable institutional attendance threshold percentage
 * @access  Admin only
 */
const updateReportSettings = async (req, res) => {
  try {
    const nextVal = req.validatedThreshold;
    await pool.query(
      `INSERT INTO system_settings (setting_key, setting_value, description, updated_by)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         setting_value = VALUES(setting_value),
         updated_by = VALUES(updated_by),
         updated_at = CURRENT_TIMESTAMP`,
      [
        'attendance_threshold_percentage',
        nextVal.toFixed(2),
        'Configurable minimum evaluated attendance percentage threshold (default 75.00%; institutional setting, not an official VIT rule).',
        req.user.user_id
      ]
    );

    const stored = await getStoredAttendanceThreshold();
    return res.status(200).json({
      status: 'success',
      message: `Attendance threshold updated to ${stored.threshold.toFixed(2)}%.`,
      data: {
        attendance_threshold_percentage: stored.threshold,
        updated_at: stored.updated_at
      }
    });
  } catch (error) {
    console.error('updateReportSettings error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to update reporting settings.' });
  }
};

/**
 * @route   GET /api/reports/overview
 * @desc    Role-scoped Overview KPIs & semester/subject comparisons
 * @access  Admin, Teacher, Student
 */
const getOverviewReport = async (req, res) => {
  try {
    const scope = await resolveReportScope(req, req.reportFilters);
    if (scope.errorStatus) return handleScopeFailure(res, scope);

    const data = await fetchOverviewReport(scope, req.reportFilters);
    return res.status(200).json({ status: 'success', data });
  } catch (error) {
    console.error('getOverviewReport error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate overview report.' });
  }
};

/**
 * @route   GET /api/reports/academic-performance
 * @desc    Role-scoped Academic Performance report (overall, subject, assessment, student, paginated details)
 * @access  Admin, Teacher, Student
 */
const getAcademicPerformanceReport = async (req, res) => {
  try {
    const scope = await resolveReportScope(req, req.reportFilters);
    if (scope.errorStatus) return handleScopeFailure(res, scope);

    const data = await fetchAcademicPerformanceReport(scope, req.reportFilters);
    return res.status(200).json({ status: 'success', data });
  } catch (error) {
    console.error('getAcademicPerformanceReport error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate academic performance report.' });
  }
};

/**
 * @route   GET /api/reports/attendance
 * @desc    Role-scoped Attendance report (overall, subject, low-attendance, paginated session history)
 * @access  Admin, Teacher, Student
 */
const getAttendanceReport = async (req, res) => {
  try {
    const scope = await resolveReportScope(req, req.reportFilters);
    if (scope.errorStatus) return handleScopeFailure(res, scope);

    const data = await fetchAttendanceReport(scope, req.reportFilters);
    return res.status(200).json({ status: 'success', data });
  } catch (error) {
    console.error('getAttendanceReport error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate attendance report.' });
  }
};

/**
 * @route   GET /api/reports/enrollment
 * @desc    Institution-wide Enrollment & Academic Structure report
 * @access  Admin only
 */
const getEnrollmentReport = async (req, res) => {
  try {
    const scope = await resolveReportScope(req, req.reportFilters);
    if (scope.errorStatus) return handleScopeFailure(res, scope);

    if (scope.role !== 'Admin') {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: Enrollment reports are restricted to Administrators.'
      });
    }

    const data = await fetchEnrollmentReport(scope, req.reportFilters);
    return res.status(200).json({ status: 'success', data });
  } catch (error) {
    console.error('getEnrollmentReport error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate enrollment report.' });
  }
};

async function loadExportPayload(req) {
  const filters = req.reportFilters;
  const scope = await resolveReportScope(req, filters);
  if (scope.errorStatus) return { scope };

  const reportType = filters.report_type || 'overview';
  if (reportType === 'enrollment' && scope.role !== 'Admin') {
    return {
      scope: {
        errorStatus: 403,
        errorMessage: 'Forbidden: Enrollment report exports are restricted to Administrators.'
      }
    };
  }

  let data;
  if (reportType === 'overview') {
    data = await fetchOverviewReport(scope, filters);
  } else if (reportType === 'academic-performance') {
    data = await fetchAcademicPerformanceReport(scope, filters, { forExport: true });
  } else if (reportType === 'attendance') {
    data = await fetchAttendanceReport(scope, filters, { forExport: true });
  } else if (reportType === 'enrollment') {
    data = await fetchEnrollmentReport(scope, filters, { forExport: true });
  }

  return { scope, reportType, filters, data };
}

function setExportTruncationHeaders(res, data) {
  const meta = data?.export_meta;
  if (meta) {
    res.setHeader('X-Export-Truncated', String(Boolean(meta.truncated)));
    res.setHeader('X-Export-Limit', String(meta.row_limit));
    res.setHeader('X-Export-Total-Rows', String(meta.total_rows));
  } else {
    res.setHeader('X-Export-Truncated', 'false');
  }
}

/**
 * @route   GET /api/reports/export/pdf
 * @desc    Export authorized, filtered report as a formatted PDF file
 * @access  Admin, Teacher, Student (enrollment restricted to Admin)
 */
const exportReportPdf = async (req, res) => {
  try {
    const payload = await loadExportPayload(req);
    if (payload.scope.errorStatus) return handleScopeFailure(res, payload.scope);

    const buffer = await buildReportPdfBuffer({
      reportType: payload.reportType,
      role: payload.scope.role,
      user: req.user,
      filters: payload.filters,
      data: payload.data
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `spa_${payload.reportType}_${payload.scope.role.toLowerCase()}_${dateTag}.pdf`;

    setExportTruncationHeaders(res, payload.data);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    return res.status(200).send(buffer);
  } catch (error) {
    console.error('exportReportPdf error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate PDF report export.' });
  }
};

/**
 * @route   GET /api/reports/export/excel
 * @desc    Export authorized, filtered report as a multi-sheet XLSX workbook
 * @access  Admin, Teacher, Student (enrollment restricted to Admin)
 */
const exportReportExcel = async (req, res) => {
  try {
    const payload = await loadExportPayload(req);
    if (payload.scope.errorStatus) return handleScopeFailure(res, payload.scope);

    const buffer = await buildReportExcelBuffer({
      reportType: payload.reportType,
      role: payload.scope.role,
      user: req.user,
      filters: payload.filters,
      data: payload.data
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `spa_${payload.reportType}_${payload.scope.role.toLowerCase()}_${dateTag}.xlsx`;

    setExportTruncationHeaders(res, payload.data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    return res.status(200).send(buffer);
  } catch (error) {
    console.error('exportReportExcel error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to generate Excel report export.' });
  }
};

module.exports = {
  getReportFilters,
  getReportSettings,
  updateReportSettings,
  getOverviewReport,
  getAcademicPerformanceReport,
  getAttendanceReport,
  getEnrollmentReport,
  exportReportPdf,
  exportReportExcel
};
