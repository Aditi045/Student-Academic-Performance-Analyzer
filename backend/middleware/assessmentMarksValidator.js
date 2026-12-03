/**
 * Assessment and Marks Validation Middleware
 * Validates request payload and parameters for Assessment and Marks REST endpoints.
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ASSESSMENT_TYPES = ['Exam', 'Quiz', 'Assignment', 'Project', 'Practical'];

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
 * Validates Assessment Creation payload.
 */
const validateCreateAssessment = (req, res, next) => {
  const {
    semester_subject_id,
    assessment_name,
    assessment_type,
    max_marks,
    weightage_percentage,
    assessment_date
  } = req.body;

  const errors = [];

  const semSubId = parseInt(semester_subject_id, 10);
  if (isNaN(semSubId) || semSubId <= 0) {
    errors.push('semester_subject_id is required and must be a positive integer.');
  }

  if (!assessment_name || typeof assessment_name !== 'string' || !assessment_name.trim()) {
    errors.push('assessment_name is required.');
  } else if (assessment_name.trim().length > 100) {
    errors.push('assessment_name cannot exceed 100 characters.');
  }

  if (assessment_type && !VALID_ASSESSMENT_TYPES.includes(assessment_type)) {
    errors.push(`assessment_type must be one of: ${VALID_ASSESSMENT_TYPES.join(', ')}.`);
  }

  const numMaxMarks = parseFloat(max_marks);
  if (isNaN(numMaxMarks) || numMaxMarks <= 0) {
    errors.push('max_marks is required and must be a number greater than 0.');
  } else if (numMaxMarks > 999.99) {
    errors.push('max_marks cannot exceed 999.99.');
  }

  if (weightage_percentage !== undefined) {
    const numWeightage = parseFloat(weightage_percentage);
    if (isNaN(numWeightage) || numWeightage <= 0 || numWeightage > 100) {
      errors.push('weightage_percentage must be a number between 0.01 and 100.00.');
    }
  }

  if (assessment_date && (!DATE_REGEX.test(assessment_date) || isNaN(Date.parse(assessment_date)))) {
    errors.push('assessment_date must be in YYYY-MM-DD format.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Assessment Update payload.
 */
const validateUpdateAssessment = (req, res, next) => {
  const {
    assessment_name,
    assessment_type,
    max_marks,
    weightage_percentage,
    assessment_date
  } = req.body;

  const errors = [];
  const allowedKeys = [
    'assessment_name',
    'assessment_type',
    'max_marks',
    'weightage_percentage',
    'assessment_date'
  ];

  const providedKeys = Object.keys(req.body).filter(k => allowedKeys.includes(k));
  if (providedKeys.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update.'
    });
  }

  if (assessment_name !== undefined) {
    if (!assessment_name || typeof assessment_name !== 'string' || !assessment_name.trim()) {
      errors.push('assessment_name cannot be empty.');
    } else if (assessment_name.trim().length > 100) {
      errors.push('assessment_name cannot exceed 100 characters.');
    }
  }

  if (assessment_type !== undefined && !VALID_ASSESSMENT_TYPES.includes(assessment_type)) {
    errors.push(`assessment_type must be one of: ${VALID_ASSESSMENT_TYPES.join(', ')}.`);
  }

  if (max_marks !== undefined) {
    const numMaxMarks = parseFloat(max_marks);
    if (isNaN(numMaxMarks) || numMaxMarks <= 0) {
      errors.push('max_marks must be a number greater than 0.');
    } else if (numMaxMarks > 999.99) {
      errors.push('max_marks cannot exceed 999.99.');
    }
  }

  if (weightage_percentage !== undefined) {
    const numWeightage = parseFloat(weightage_percentage);
    if (isNaN(numWeightage) || numWeightage <= 0 || numWeightage > 100) {
      errors.push('weightage_percentage must be between 0.01 and 100.00.');
    }
  }

  if (assessment_date !== undefined && assessment_date !== null && (!DATE_REGEX.test(assessment_date) || isNaN(Date.parse(assessment_date)))) {
    errors.push('assessment_date must be in YYYY-MM-DD format.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Marks Entry payload.
 */
const validateEnterMarks = (req, res, next) => {
  const {
    assessment_id,
    enrollment_id,
    marks_obtained,
    grade,
    remarks
  } = req.body;

  const errors = [];

  const assId = parseInt(assessment_id, 10);
  if (isNaN(assId) || assId <= 0) {
    errors.push('assessment_id is required and must be a positive integer.');
  }

  const enrId = parseInt(enrollment_id, 10);
  if (isNaN(enrId) || enrId <= 0) {
    errors.push('enrollment_id is required and must be a positive integer.');
  }

  const numMarks = parseFloat(marks_obtained);
  if (isNaN(numMarks) || numMarks < 0) {
    errors.push('marks_obtained is required and must be a non-negative number (>= 0).');
  } else if (numMarks > 999.99) {
    errors.push('marks_obtained cannot exceed 999.99.');
  }

  if (grade && (typeof grade !== 'string' || grade.trim().length > 5)) {
    errors.push('grade cannot exceed 5 characters.');
  }

  if (remarks && (typeof remarks !== 'string' || remarks.trim().length > 255)) {
    errors.push('remarks cannot exceed 255 characters.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Marks Update payload.
 */
const validateUpdateMarks = (req, res, next) => {
  const { marks_obtained, grade, remarks } = req.body;
  const errors = [];

  const allowedKeys = ['marks_obtained', 'grade', 'remarks'];
  const provided = Object.keys(req.body).filter(k => allowedKeys.includes(k));

  if (provided.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update (marks_obtained, grade, remarks).'
    });
  }

  if (marks_obtained !== undefined) {
    const numMarks = parseFloat(marks_obtained);
    if (isNaN(numMarks) || numMarks < 0) {
      errors.push('marks_obtained must be a non-negative number (>= 0).');
    } else if (numMarks > 999.99) {
      errors.push('marks_obtained cannot exceed 999.99.');
    }
  }

  if (grade !== undefined && grade !== null && (typeof grade !== 'string' || grade.trim().length > 5)) {
    errors.push('grade cannot exceed 5 characters.');
  }

  if (remarks !== undefined && remarks !== null && (typeof remarks !== 'string' || remarks.trim().length > 255)) {
    errors.push('remarks cannot exceed 255 characters.');
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Bulk Marks Entry payload.
 */
const validateBulkEnterMarks = (req, res, next) => {
  const { assessment_id, entries } = req.body;
  const errors = [];

  const assId = parseInt(assessment_id, 10);
  if (isNaN(assId) || assId <= 0) {
    errors.push('assessment_id is required and must be a positive integer.');
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    errors.push('entries must be a non-empty array of student marks.');
  } else if (entries.length > 200) {
    errors.push('Maximum 200 mark entries can be saved in a single batch.');
  } else {
    entries.forEach((item, idx) => {
      if (!item || typeof item !== 'object') {
        errors.push(`Entry #${idx + 1} must be an object.`);
        return;
      }
      const enrId = parseInt(item.enrollment_id, 10);
      if (isNaN(enrId) || enrId <= 0) {
        errors.push(`Entry #${idx + 1}: valid enrollment_id is required.`);
      }
      const numMarks = parseFloat(item.marks_obtained);
      if (item.marks_obtained === undefined || item.marks_obtained === null || item.marks_obtained === '' || isNaN(numMarks) || numMarks < 0) {
        errors.push(`Entry #${idx + 1}: marks_obtained must be a non-negative number (>= 0).`);
      } else if (numMarks > 999.99) {
        errors.push(`Entry #${idx + 1}: marks_obtained cannot exceed 999.99.`);
      }
      if (item.grade !== undefined && item.grade !== null && (typeof item.grade !== 'string' || item.grade.trim().length > 5)) {
        errors.push(`Entry #${idx + 1}: grade cannot exceed 5 characters.`);
      }
      if (item.remarks !== undefined && item.remarks !== null && (typeof item.remarks !== 'string' || item.remarks.trim().length > 255)) {
        errors.push(`Entry #${idx + 1}: remarks cannot exceed 255 characters.`);
      }
    });
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: errors[0], errors });
  }

  next();
};

module.exports = {
  validateId,
  validateCreateAssessment,
  validateUpdateAssessment,
  validateEnterMarks,
  validateBulkEnterMarks,
  validateUpdateMarks
};
