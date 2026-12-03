/**
 * Academic Validation Middleware
 * Validates request payload and parameters for Academic Management REST endpoints.
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ENROLLMENT_STATUSES = ['Enrolled', 'Completed', 'Dropped'];

/**
 * Validates route integer ID parameters.
 */
const validateId = (paramName = 'id') => (req, res, next) => {
  const value = req.params[paramName];
  const numId = parseInt(value, 10);

  if (isNaN(numId) || numId <= 0 || String(numId) !== String(value)) {
    return res.status(400).json({
      status: 'error',
      message: `Invalid '${paramName}' parameter. Must be a positive integer.`
    });
  }

  req.validatedIds = req.validatedIds || {};
  req.validatedIds[paramName] = numId;
  next();
};

/**
 * Validates Academic Year Creation.
 */
const validateCreateAcademicYear = (req, res, next) => {
  const { year_name, start_date, end_date } = req.body;
  const errors = [];

  if (!year_name || typeof year_name !== 'string' || !year_name.trim()) {
    errors.push('year_name is required.');
  } else if (year_name.trim().length > 20) {
    errors.push('year_name cannot exceed 20 characters.');
  }

  if (!start_date || !DATE_REGEX.test(start_date) || isNaN(Date.parse(start_date))) {
    errors.push('start_date is required in YYYY-MM-DD format.');
  }

  if (!end_date || !DATE_REGEX.test(end_date) || isNaN(Date.parse(end_date))) {
    errors.push('end_date is required in YYYY-MM-DD format.');
  }

  if (start_date && end_date && start_date >= end_date) {
    errors.push('end_date must be strictly after start_date.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Academic Year Update.
 */
const validateUpdateAcademicYear = (req, res, next) => {
  const { year_name, start_date, end_date } = req.body;
  const errors = [];

  if (year_name === undefined && start_date === undefined && end_date === undefined) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update (year_name, start_date, end_date).'
    });
  }

  if (year_name !== undefined) {
    if (!year_name || typeof year_name !== 'string' || !year_name.trim()) {
      errors.push('year_name cannot be empty.');
    } else if (year_name.trim().length > 20) {
      errors.push('year_name cannot exceed 20 characters.');
    }
  }

  if (start_date !== undefined && (!DATE_REGEX.test(start_date) || isNaN(Date.parse(start_date)))) {
    errors.push('start_date must be in YYYY-MM-DD format.');
  }

  if (end_date !== undefined && (!DATE_REGEX.test(end_date) || isNaN(Date.parse(end_date)))) {
    errors.push('end_date must be in YYYY-MM-DD format.');
  }

  if (start_date && end_date && start_date >= end_date) {
    errors.push('end_date must be strictly after start_date.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Semester Creation.
 */
const validateCreateSemester = (req, res, next) => {
  const { academic_year_id, semester_number, term_name, start_date, end_date } = req.body;
  const errors = [];

  const yearId = parseInt(academic_year_id, 10);
  if (isNaN(yearId) || yearId <= 0) {
    errors.push('academic_year_id is required and must be a positive integer.');
  }

  const semNum = parseInt(semester_number, 10);
  if (isNaN(semNum) || semNum < 1 || semNum > 12) {
    errors.push('semester_number must be an integer between 1 and 12.');
  }

  if (!term_name || typeof term_name !== 'string' || !term_name.trim()) {
    errors.push('term_name is required.');
  } else if (term_name.trim().length > 50) {
    errors.push('term_name cannot exceed 50 characters.');
  }

  if (!start_date || !DATE_REGEX.test(start_date) || isNaN(Date.parse(start_date))) {
    errors.push('start_date is required in YYYY-MM-DD format.');
  }

  if (!end_date || !DATE_REGEX.test(end_date) || isNaN(Date.parse(end_date))) {
    errors.push('end_date is required in YYYY-MM-DD format.');
  }

  if (start_date && end_date && start_date >= end_date) {
    errors.push('end_date must be strictly after start_date.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Semester Update.
 */
const validateUpdateSemester = (req, res, next) => {
  const { academic_year_id, semester_number, term_name, start_date, end_date } = req.body;
  const errors = [];

  const provided = Object.keys(req.body).filter(k =>
    ['academic_year_id', 'semester_number', 'term_name', 'start_date', 'end_date'].includes(k)
  );

  if (provided.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update.'
    });
  }

  if (academic_year_id !== undefined) {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) errors.push('academic_year_id must be a positive integer.');
  }

  if (semester_number !== undefined) {
    const semNum = parseInt(semester_number, 10);
    if (isNaN(semNum) || semNum < 1 || semNum > 12) errors.push('semester_number must be between 1 and 12.');
  }

  if (term_name !== undefined) {
    if (!term_name || typeof term_name !== 'string' || !term_name.trim()) errors.push('term_name cannot be empty.');
    else if (term_name.trim().length > 50) errors.push('term_name cannot exceed 50 characters.');
  }

  if (start_date !== undefined && (!DATE_REGEX.test(start_date) || isNaN(Date.parse(start_date)))) {
    errors.push('start_date must be in YYYY-MM-DD format.');
  }

  if (end_date !== undefined && (!DATE_REGEX.test(end_date) || isNaN(Date.parse(end_date)))) {
    errors.push('end_date must be in YYYY-MM-DD format.');
  }

  if (start_date && end_date && start_date >= end_date) {
    errors.push('end_date must be strictly after start_date.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Subject Creation.
 */
const validateCreateSubject = (req, res, next) => {
  const { subject_code, subject_name, credits, department } = req.body;
  const errors = [];

  if (!subject_code || typeof subject_code !== 'string' || !subject_code.trim()) {
    errors.push('subject_code is required.');
  } else if (subject_code.trim().length > 20) {
    errors.push('subject_code cannot exceed 20 characters.');
  }

  if (!subject_name || typeof subject_name !== 'string' || !subject_name.trim()) {
    errors.push('subject_name is required.');
  } else if (subject_name.trim().length > 100) {
    errors.push('subject_name cannot exceed 100 characters.');
  }

  const numCredits = parseFloat(credits !== undefined ? credits : 3.0);
  if (isNaN(numCredits) || numCredits <= 0.0 || numCredits > 10.0) {
    errors.push('credits must be a decimal number greater than 0.0 and at most 10.0.');
  }

  if (!department || typeof department !== 'string' || !department.trim()) {
    errors.push('department is required.');
  } else if (department.trim().length > 50) {
    errors.push('department cannot exceed 50 characters.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Subject Update.
 */
const validateUpdateSubject = (req, res, next) => {
  const { subject_code, subject_name, credits, department } = req.body;
  const errors = [];

  const provided = Object.keys(req.body).filter(k =>
    ['subject_code', 'subject_name', 'credits', 'department'].includes(k)
  );

  if (provided.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update.'
    });
  }

  if (subject_code !== undefined) {
    if (!subject_code || typeof subject_code !== 'string' || !subject_code.trim()) errors.push('subject_code cannot be empty.');
    else if (subject_code.trim().length > 20) errors.push('subject_code cannot exceed 20 characters.');
  }

  if (subject_name !== undefined) {
    if (!subject_name || typeof subject_name !== 'string' || !subject_name.trim()) errors.push('subject_name cannot be empty.');
    else if (subject_name.trim().length > 100) errors.push('subject_name cannot exceed 100 characters.');
  }

  if (credits !== undefined) {
    const numCredits = parseFloat(credits);
    if (isNaN(numCredits) || numCredits <= 0.0 || numCredits > 10.0) {
      errors.push('credits must be between 0.1 and 10.0.');
    }
  }

  if (department !== undefined) {
    if (!department || typeof department !== 'string' || !department.trim()) errors.push('department cannot be empty.');
    else if (department.trim().length > 50) errors.push('department cannot exceed 50 characters.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Semester-Subject Assignment.
 */
const validateAssignSemesterSubject = (req, res, next) => {
  const { semester_id, subject_id, academic_year_id, teacher_id, faculty_name } = req.body;
  const errors = [];

  const semId = parseInt(semester_id, 10);
  if (isNaN(semId) || semId <= 0) {
    errors.push('semester_id is required and must be a positive integer.');
  }

  const subId = parseInt(subject_id, 10);
  if (isNaN(subId) || subId <= 0) {
    errors.push('subject_id is required and must be a positive integer.');
  }

  if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) {
      errors.push('academic_year_id must be a positive integer.');
    }
  }

  if (teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
    const tId = parseInt(teacher_id, 10);
    if (isNaN(tId) || tId <= 0) {
      errors.push('teacher_id must be a positive integer.');
    }
  }

  if (faculty_name !== undefined && faculty_name !== null && faculty_name !== '') {
    if (typeof faculty_name !== 'string' || faculty_name.trim().length > 100) {
      errors.push('faculty_name cannot exceed 100 characters.');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Semester-Subject Update (Teacher assignment / offering edit).
 */
const validateUpdateSemesterSubject = (req, res, next) => {
  const { semester_id, subject_id, academic_year_id, teacher_id, faculty_name } = req.body;
  const errors = [];

  const provided = Object.keys(req.body).filter(k =>
    ['semester_id', 'subject_id', 'academic_year_id', 'teacher_id', 'faculty_name'].includes(k)
  );

  if (provided.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update (semester_id, subject_id, teacher_id, faculty_name).'
    });
  }

  if (semester_id !== undefined) {
    const semId = parseInt(semester_id, 10);
    if (isNaN(semId) || semId <= 0) errors.push('semester_id must be a positive integer.');
  }

  if (subject_id !== undefined) {
    const subId = parseInt(subject_id, 10);
    if (isNaN(subId) || subId <= 0) errors.push('subject_id must be a positive integer.');
  }

  if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) errors.push('academic_year_id must be a positive integer.');
  }

  if (teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
    const tId = parseInt(teacher_id, 10);
    if (isNaN(tId) || tId <= 0) errors.push('teacher_id must be a positive integer.');
  }

  if (faculty_name !== undefined && faculty_name !== null && faculty_name !== '') {
    if (typeof faculty_name !== 'string' || faculty_name.trim().length > 100) {
      errors.push('faculty_name cannot exceed 100 characters.');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Student Semester Enrollment.
 */
const validateEnrollStudent = (req, res, next) => {
  const { student_id, semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;
  const errors = [];

  const stuId = parseInt(student_id, 10);
  if (isNaN(stuId) || stuId <= 0) {
    errors.push('student_id is required and must be a positive integer.');
  }

  const semId = parseInt(semester_id, 10);
  if (isNaN(semId) || semId <= 0) {
    errors.push('semester_id is required and must be a positive integer.');
  }

  if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) {
      errors.push('academic_year_id must be a positive integer.');
    }
  }

  if (enrollment_date && (!DATE_REGEX.test(enrollment_date) || isNaN(Date.parse(enrollment_date)))) {
    errors.push('enrollment_date must be in YYYY-MM-DD format.');
  }

  if (enrollment_status && !ENROLLMENT_STATUSES.includes(enrollment_status)) {
    errors.push(`enrollment_status must be one of: ${ENROLLMENT_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Bulk Student Semester Enrollment.
 */
const validateBulkEnrollStudents = (req, res, next) => {
  const { student_ids, semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;
  const errors = [];

  const semId = parseInt(semester_id, 10);
  if (isNaN(semId) || semId <= 0) {
    errors.push('semester_id is required and must be a positive integer.');
  }

  if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) {
      errors.push('academic_year_id must be a positive integer.');
    }
  }

  if (!Array.isArray(student_ids) || student_ids.length === 0) {
    errors.push('student_ids must be a non-empty array of student IDs.');
  } else if (student_ids.length > 200) {
    errors.push('Cannot bulk enroll more than 200 students in a single batch.');
  } else {
    const invalidId = student_ids.find(id => {
      const n = parseInt(id, 10);
      return isNaN(n) || n <= 0;
    });
    if (invalidId !== undefined) {
      errors.push('All entries in student_ids must be positive integers.');
    }
  }

  if (enrollment_date && (!DATE_REGEX.test(enrollment_date) || isNaN(Date.parse(enrollment_date)))) {
    errors.push('enrollment_date must be in YYYY-MM-DD format.');
  }

  if (enrollment_status && !ENROLLMENT_STATUSES.includes(enrollment_status)) {
    errors.push(`enrollment_status must be one of: ${ENROLLMENT_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Student Semester Enrollment Update.
 */
const validateUpdateEnrollment = (req, res, next) => {
  const { semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;
  const errors = [];

  if (semester_id === undefined && enrollment_date === undefined && enrollment_status === undefined) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one field to update (semester_id, enrollment_date, enrollment_status).'
    });
  }

  if (semester_id !== undefined) {
    const semId = parseInt(semester_id, 10);
    if (isNaN(semId) || semId <= 0) errors.push('semester_id must be a positive integer.');
  }

  if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
    const yearId = parseInt(academic_year_id, 10);
    if (isNaN(yearId) || yearId <= 0) errors.push('academic_year_id must be a positive integer.');
  }

  if (enrollment_date !== undefined && (!DATE_REGEX.test(enrollment_date) || isNaN(Date.parse(enrollment_date)))) {
    errors.push('enrollment_date must be in YYYY-MM-DD format.');
  }

  if (enrollment_status !== undefined && !ENROLLMENT_STATUSES.includes(enrollment_status)) {
    errors.push(`enrollment_status must be one of: ${ENROLLMENT_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

module.exports = {
  validateId,
  validateCreateAcademicYear,
  validateUpdateAcademicYear,
  validateCreateSemester,
  validateUpdateSemester,
  validateCreateSubject,
  validateUpdateSubject,
  validateAssignSemesterSubject,
  validateUpdateSemesterSubject,
  validateEnrollStudent,
  validateBulkEnrollStudents,
  validateUpdateEnrollment
};
