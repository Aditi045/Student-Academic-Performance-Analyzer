# Assessment, Marks & Performance REST API Documentation

This document specifies the RESTful endpoints for managing Assessments, Student Marks, and SQL-driven Performance Analytics in the **Student Academic Performance Analyzer**:
1. Assessments (`/api/assessments`)
2. Marks (`/api/marks`)
3. Performance Analytics (`/api/performance`)

All endpoints accept and return JSON (`Content-Type: application/json`), execute parameterized SQL queries against MySQL `student_performance_db`, and are protected by multi-level database integrity triggers.

---

## Module 1: Assessment Management

Base path: `/api/assessments`

### 1. Create Assessment
- **Method & URL**: `POST /api/assessments`
- **Description**: Creates an assessment (Exam, Quiz, Assignment, Project, Practical) for a specific semester-subject offering.
- **Request Body**:
  ```json
  {
    "semester_subject_id": 1,
    "assessment_name": "Midterm Exam",
    "assessment_type": "Exam",
    "max_marks": 50.00,
    "weightage_percentage": 30.00,
    "assessment_date": "2025-10-15"
  }
  ```
- **Validation**:
  - `semester_subject_id`: Required positive integer.
  - `assessment_name`: Required string (max 100 characters).
  - `assessment_type`: Optional enum: `'Exam'`, `'Quiz'`, `'Assignment'`, `'Project'`, `'Practical'` (default `'Exam'`).
  - `max_marks`: Required positive decimal (> 0 and <= 999.99).
  - `weightage_percentage`: Optional decimal (> 0 and <= 100.00, default `100.00`).
  - `assessment_date`: Optional date in `YYYY-MM-DD` format.
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Assessment created successfully.",
    "data": {
      "assessment_id": 1,
      "semester_subject_id": 1,
      "assessment_name": "Midterm Exam",
      "assessment_type": "Exam",
      "max_marks": 50.00,
      "weightage_percentage": 30.00,
      "assessment_date": "2025-10-15",
      "subject_id": 1,
      "subject_code": "CS301",
      "subject_name": "Database Management Systems",
      "semester_id": 1,
      "term_name": "Semester 1",
      "semester_number": 1,
      "year_name": "2025-2026"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: Input validation failed.
  - `404 Not Found`: Semester-subject offering not found.
  - `409 Conflict`: Assessment with this name already exists for this subject offering.

### 2. Get All Assessments
- **Method & URL**: `GET /api/assessments`
- **Query Parameters (Optional Filters)**:
  - `semester_subject_id`: Filter by specific offering.
  - `assessment_type`: Filter by type (`Exam`, `Quiz`, etc.).
  - `semester_id`: Filter by semester.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "count": 2,
    "data": [
      {
        "assessment_id": 1,
        "assessment_name": "Midterm Exam",
        "assessment_type": "Exam",
        "max_marks": 50.00,
        "weightage_percentage": 30.00,
        "subject_code": "CS301",
        "subject_name": "Database Management Systems",
        "term_name": "Semester 1"
      }
    ]
  }
  ```

### 3. Get Assessment by ID
- **Method & URL**: `GET /api/assessments/:id`
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "data": {
      "assessment_id": 1,
      "assessment_name": "Midterm Exam",
      "max_marks": 50.00,
      "weightage_percentage": 30.00
    }
  }
  ```
- **Error Responses**:
  - `404 Not Found`: Assessment ID not found.

### 4. Get Assessments by Semester Subject Offering
- **Method & URL**: `GET /api/assessments/semester-subject/:semester_subject_id`
- **Response (`200 OK`)**: Returns list of all assessments defined for that subject offering.

### 5. Update Assessment Details
- **Method & URL**: `PUT /api/assessments/:id`
- **Request Body**: Any updatable field (`assessment_name`, `assessment_type`, `max_marks`, `weightage_percentage`, `assessment_date`).
- **Database Trigger Guard**:
  - If `max_marks` is reduced below any existing student score in `marks`, trigger `trg_before_update_assessments` aborts the update with SQLSTATE 45000.
- **Response (`200 OK`)**: Returns updated assessment details.
- **Error Responses**:
  - `400 Bad Request`: Validation failure or trigger block (`Cannot reduce assessment max_marks below an existing marks_obtained record`).
  - `409 Conflict`: Name conflict with another assessment in the same subject offering.

### 6. Delete Assessment
- **Method & URL**: `DELETE /api/assessments/:id`
- **Integrity Guard**: Deletion is blocked if dependent marks records exist.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "message": "Assessment 'Midterm Exam' (ID 1) deleted successfully."
  }
  ```
- **Error Responses**:
  - `409 Conflict`: Cannot delete assessment because associated marks records exist.

---

## Module 2: Marks Management

Base path: `/api/marks`

### 1. Record Marks for Student
- **Method & URL**: `POST /api/marks`
- **Description**: Records a student's score for an assessment component under their semester enrollment.
- **Request Body**:
  ```json
  {
    "assessment_id": 1,
    "enrollment_id": 1,
    "marks_obtained": 42.50,
    "grade": "A",
    "remarks": "Solid performance"
  }
  ```
- **Integrity Triggers Enforced (`trg_before_insert_marks`)**:
  1. **Marks Ceiling**: `marks_obtained` cannot exceed assessment `max_marks`.
  2. **Semester Consistency**: The student's semester enrollment must match the assessment's semester offering.
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Marks recorded successfully.",
    "data": {
      "mark_id": 1,
      "assessment_id": 1,
      "enrollment_id": 1,
      "marks_obtained": 42.50,
      "grade": "A",
      "remarks": "Solid performance",
      "percentage": 85.00,
      "assessment_name": "Midterm Exam",
      "max_marks": 50.00,
      "subject_code": "CS301",
      "roll_number": "STU2025001",
      "first_name": "Alice",
      "last_name": "Smith"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: Trigger violation (`marks_obtained cannot exceed assessment max_marks` or `Student semester enrollment does not match assessment semester offering`).
  - `404 Not Found`: Assessment or enrollment not found.
  - `409 Conflict`: Marks already entered for this student in this assessment.

### 1A. Bulk Save / Update Marks
- **Method & URL**: `POST /api/marks/bulk`
- **Authorization**: `Admin`, `Teacher` (only for assessments belonging to offerings assigned to the authenticated Teacher; otherwise returns `403 Forbidden`).
- **Description**: Atomically creates or updates marks for multiple enrolled students under a single assessment inside a MySQL transaction with per-row savepoints (`SAVEPOINT sp_mark_batch`).
- **Request Body**:
  ```json
  {
    "assessment_id": 1,
    "entries": [
      { "enrollment_id": 1, "marks_obtained": 46.00, "grade": "A+", "remarks": "Excellent" },
      { "enrollment_id": 2, "marks_obtained": 39.00, "remarks": "Good progress" }
    ]
  }
  ```
- **Validation**:
  - `assessment_id`: Required positive integer.
  - `entries`: Non-empty array (max `200` items). Each item validates `enrollment_id` (> 0), `marks_obtained` (`>= 0` and `<= 999.99`), optional `grade` (<= 5 chars), and optional `remarks` (<= 255 chars).
  - Per-row transaction checks enforce `marks_obtained <= assessment.max_marks`, matching enrollment `semester_id`, and MySQL `marks` triggers (`trg_before_insert_marks` / `trg_before_update_marks`).
- **Response Codes**:
  - `200 OK` (`status: "success"`): All entries saved (`created_count`, `updated_count`).
  - `207 Multi-Status` (`status: "partial"`): Partial success with row-level `succeeded` and `failed` arrays.
  - `400 Bad Request` (`status: "error"`): Validation failure or all entries failed.
  - `403 Forbidden`: Teacher attempted bulk marks entry for an unassigned subject offering.

### 2. Get All Marks
- **Method & URL**: `GET /api/marks`
- **Query Parameters**: `student_id`, `assessment_id`, `enrollment_id`, `semester_id`, `semester_subject_id`.
- **Response (`200 OK`)**: Returns marks list joined with assessment, subject, student, and semester data.

### 3. Get Mark by ID
- **Method & URL**: `GET /api/marks/:id`
- **Response (`200 OK`)**: Returns individual mark details.

### 4. Get Marks by Student
- **Method & URL**: `GET /api/marks/student/:student_id`
- **Response (`200 OK`)**: Returns student summary and full historical marks across all enrolled semesters.

### 5. Get Marks by Assessment
- **Method & URL**: `GET /api/marks/assessment/:assessment_id`
- **Response (`200 OK`)**: Returns assessment info and all student submissions ordered by roll number.

### 6. Update Marks
- **Method & URL**: `PUT /api/marks/:id`
- **Request Body**:
  ```json
  {
    "marks_obtained": 45.00,
    "grade": "A+",
    "remarks": "Re-evaluation complete"
  }
  ```
- **Database Trigger Guard (`trg_before_update_marks`)**: Rejects scores exceeding `max_marks`.
- **Response (`200 OK`)**: Returns updated record.

### 7. Delete Mark
- **Method & URL**: `DELETE /api/marks/:id`
- **Response (`200 OK`)**: Deletes mark record.

---

## Module 3: Performance Calculations & Analytics

Base path: `/api/performance`

### 1. Student Overall Performance
- **Method & URL**: `GET /api/performance/student/:student_id/overall`
- **Description**: Computes overall GPA, cumulative percentages, semester breakdown, and subject breakdown across all academic history using SQL aggregation.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "student": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "first_name": "Alice",
      "last_name": "Smith"
    },
    "summary": {
      "total_assessments_taken": 4,
      "total_marks_obtained": 260.00,
      "total_max_marks": 300.00,
      "overall_percentage": 86.67,
      "classification": "First Class with Distinction (A)"
    },
    "semester_breakdown": [
      {
        "semester_id": 1,
        "term_name": "Semester 1",
        "semester_number": 1,
        "assessments_taken": 4,
        "total_marks_obtained": 260.00,
        "total_max_marks": 300.00,
        "percentage": 86.67,
        "classification": "First Class with Distinction (A)"
      }
    ],
    "subject_breakdown": [
      {
        "subject_id": 1,
        "subject_code": "CS301",
        "subject_name": "Database Management Systems",
        "credits": 4,
        "assessments_taken": 2,
        "total_marks_obtained": 130.00,
        "total_max_marks": 150.00,
        "percentage": 86.67,
        "classification": "First Class with Distinction (A)"
      }
    ]
  }
  ```
- **Division by Zero Safety**: Returns `overall_percentage: 0.00` and `classification: "Not Evaluated"` when no assessments have been taken.

### 2. Student Semester Performance
- **Method & URL**: `GET /api/performance/student/:student_id/semester/:semester_id`
- **Description**: Computes student performance within a specific semester offering, with subject-level metrics and assessment breakdown.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "student": { "roll_number": "STU2025001", "first_name": "Alice" },
    "semester": { "term_name": "Semester 1", "semester_number": 1 },
    "summary": {
      "total_assessments_taken": 2,
      "total_marks_obtained": 130.00,
      "total_max_marks": 150.00,
      "percentage": 86.67,
      "classification": "First Class with Distinction (A)"
    },
    "subjects": [...],
    "marks_details": [...]
  }
  ```

### 3. Semester Subject Class Performance
- **Method & URL**: `GET /api/performance/semester-subject/:semester_subject_id`
- **Description**: Computes class-wide performance analytics for an offering.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "subject_offering": {
      "semester_subject_id": 1,
      "subject_code": "CS301",
      "subject_name": "Database Management Systems",
      "term_name": "Semester 1"
    },
    "class_summary": {
      "total_students_enrolled": 30,
      "students_evaluated": 28,
      "class_average_percentage": 78.45,
      "highest_percentage": 96.00,
      "lowest_percentage": 42.00
    },
    "assessments": [
      {
        "assessment_id": 1,
        "assessment_name": "Midterm Exam",
        "max_marks": 50.00,
        "submissions_count": 28,
        "average_score": 39.22,
        "highest_score": 48.00,
        "lowest_score": 21.00,
        "average_percentage": 78.44
      }
    ],
    "students": [
      {
        "student_id": 1,
        "roll_number": "STU2025001",
        "first_name": "Alice",
        "last_name": "Smith",
        "enrollment_id": 1,
        "assessments_taken": 2,
        "total_marks_obtained": 130.00,
        "total_max_marks": 150.00,
        "percentage": 86.67
      }
    ]
  }
  ```

---

## Performance Classification Rubric

Percentages map directly to standard Indian university academic classifications:
- **`>= 90%`**: Distinction (A+)
- **`>= 80%`**: First Class with Distinction (A)
- **`>= 70%`**: First Class (B+)
- **`>= 60%`**: Higher Second Class (B)
- **`>= 50%`**: Second Class (C)
- **`>= 40%`**: Pass Class (D)
- **`< 40%`**: Fail (F)
- **`0% / No Marks`**: Not Evaluated

---

## Database Triggers Reference

| Trigger Name | Table | Event | Business Rule Enforced |
|:-------------|:------|:------|:------------------------|
| `trg_before_insert_marks` | `marks` | `BEFORE INSERT` | Rejects `marks_obtained > max_marks` OR student enrollment semester mismatch. |
| `trg_before_update_marks` | `marks` | `BEFORE UPDATE` | Rejects `marks_obtained > max_marks` on score updates. |
| `trg_before_update_assessments` | `assessments` | `BEFORE UPDATE` | Prevents reducing `max_marks` below any existing `marks_obtained`. |
| `trg_before_update_student_semesters` | `student_semesters` | `BEFORE UPDATE` | Prevents altering enrollment semester when marks/attendance exist. |

---

## Test Suite Execution

Run the automated integration test suite:
```bash
npm run test:marks-api
```

Runs 36 integration assertions covering creation, duplicate rejection, trigger boundaries, ceiling violations, semester mismatches, calculation accuracy, and concludes with a zero-residual row check across all 10 relational tables.
