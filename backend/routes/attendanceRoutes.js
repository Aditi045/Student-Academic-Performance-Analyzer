/**
 * Unified Attendance Express Router
 * Aggregates sessions, records, and analytics sub-routers.
 */
const express = require('express');
const router = express.Router();

const sessionRoutes = require('./attendanceSessionRoutes');
const recordRoutes = require('./attendanceRecordRoutes');
const analyticsRoutes = require('./attendanceAnalyticsRoutes');

// Mount sub-modules
router.use('/sessions', sessionRoutes);
router.use('/records', recordRoutes);
router.use('/analytics', analyticsRoutes);

module.exports = router;
