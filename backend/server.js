const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const { testConnection } = require('./config/db');
const { connectMongoDB, getMongoStatus } = require('./config/mongodb');
const { validateJwtSecret } = require('./utils/authUtils');

// Route modules
const authRoutes = require('./routes/authRoutes');
const studentRoutes = require('./routes/studentRoutes');
const academicYearRoutes = require('./routes/academicYearRoutes');
const semesterRoutes = require('./routes/semesterRoutes');
const subjectRoutes = require('./routes/subjectRoutes');
const semesterSubjectRoutes = require('./routes/semesterSubjectRoutes');
const enrollmentRoutes = require('./routes/enrollmentRoutes');
const assessmentRoutes = require('./routes/assessmentRoutes');
const marksRoutes = require('./routes/marksRoutes');
const performanceRoutes = require('./routes/performanceRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const attendanceSessionRoutes = require('./routes/attendanceSessionRoutes');
const attendanceRecordRoutes = require('./routes/attendanceRecordRoutes');
const teacherRoutes = require('./routes/teacherRoutes');
const userRoutes = require('./routes/userRoutes');
const studentPortalRoutes = require('./routes/studentPortalRoutes');
const reportRoutes = require('./routes/reportRoutes');

// Load environment variables
dotenv.config();

const app = express();

// Security hardening & headers
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

const corsOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(o => o.trim()).filter(Boolean)
  : null;

// Middleware
app.use(cors({
  origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true,
  exposedHeaders: ['Content-Disposition', 'X-Export-Truncated', 'X-Export-Limit', 'X-Export-Total-Rows']
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Health Check Endpoint (Backend Server)
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'success',
    message: 'Backend server is running',
    timestamp: new Date().toISOString()
  });
});

// Database Health Check Endpoint (MySQL)
app.get('/api/db-health', async (req, res) => {
  try {
    const dbStatus = await testConnection();

    if (!dbStatus.success) {
      return res.status(500).json({
        status: 'error',
        message: 'Database connection failed',
        error: 'Unable to connect to the MySQL database. Please verify service status and credentials in .env.'
      });
    }

    res.status(200).json({
      status: 'success',
      message: 'Database connected successfully',
      database: dbStatus.databaseName,
      version: dbStatus.mysqlVersion,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
      error: 'An unexpected error occurred while communicating with the database.'
    });
  }
});

// Database Health Check Endpoint (MongoDB Atlas)
app.get('/api/mongodb-health', (req, res) => {
  try {
    const mongoStatus = getMongoStatus();

    if (!mongoStatus.connected) {
      return res.status(500).json({
        status: 'error',
        message: 'MongoDB Atlas is not connected',
        state: mongoStatus.state,
        error: 'MongoDB Atlas connection is inactive. Ensure MONGODB_URI is configured correctly in .env.'
      });
    }

    res.status(200).json({
      status: 'success',
      message: 'MongoDB Atlas connected successfully',
      state: mongoStatus.state,
      database: mongoStatus.database,
      host: mongoStatus.host,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'MongoDB Atlas health check failed',
      error: 'An unexpected error occurred while checking MongoDB status.'
    });
  }
});

// REST API Route Mounts
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/academic-years', academicYearRoutes);
app.use('/api/semesters', semesterRoutes);
app.use('/api/subjects', subjectRoutes);
app.use('/api/semester-subjects', semesterSubjectRoutes);
app.use('/api/enrollments', enrollmentRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/marks', marksRoutes);
app.use('/api/performance', performanceRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/attendance-sessions', attendanceSessionRoutes);
app.use('/api/attendance-records', attendanceRecordRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/users', userRoutes);
app.use('/api/student', studentPortalRoutes);
app.use('/api/reports', reportRoutes);

// Static frontend assets
app.use(express.static(path.join(__dirname, '../frontend')));

// Direct page navigation routes
app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/pages/admin.html'));
});
app.get('/teacher', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/pages/teacher.html'));
});
app.get('/student', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/pages/student.html'));
});

// Port configuration (default to 5000)
const PORT = process.env.PORT || 5000;

app.listen(PORT, async () => {
  console.log(`Server is running on port ${PORT}`);

  // Validate JWT Secret configuration on startup
  try {
    validateJwtSecret();
    console.log('JWT configuration: Secret validated successfully.');
  } catch (err) {
    console.error(`JWT configuration error on startup: ${err.message}`);
  }

  // Test MySQL connection on startup
  try {
    const dbStatus = await testConnection();
    if (dbStatus.success) {
      console.log(`MySQL connected successfully: ${dbStatus.databaseName} (v${dbStatus.mysqlVersion})`);
    } else {
      console.error('MySQL connection failed on startup. Verify credentials in .env.');
    }
  } catch (err) {
    console.error('MySQL connection error on startup.');
  }

  // Connect MongoDB Atlas on startup
  try {
    const mongoResult = await connectMongoDB();
    if (mongoResult.success) {
      console.log(`MongoDB Atlas connected successfully: ${mongoResult.database || 'ready'}`);
    } else {
      console.warn(`MongoDB Atlas not connected: ${mongoResult.message}`);
    }
  } catch (err) {
    console.error('MongoDB Atlas connection error on startup.');
  }
});
