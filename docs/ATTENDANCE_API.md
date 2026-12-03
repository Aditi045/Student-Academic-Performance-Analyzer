# Attendance Management & Analytics REST API Documentation

This document specifies the RESTful endpoints for managing Attendance Sessions, Attendance Records, and SQL-driven Attendance Analytics in the **Student Academic Performance Analyzer**:
1. Attendance Sessions (`/api/attendance/sessions` or `/api/attendance-sessions`)
2. Attendance Records (`/api/attendance/records` or `/api/attendance-records`)
3. Attendance Analytics (`/api/attendance/analytics`)

All endpoints accept and return JSON (`Content-Type: application/json`), execute parameterized SQL queries against MySQL `student_performance_db`, and are protected by relational foreign-key integrity constraints and database triggers.

---

## Attendance Calculation & Business Rules

### Treatment of Attendance Statuses
The database schema supports four attendance statuses: `Present`, `Absent`, `Late`, and `Excused`.

1. **`Present`**: The student attended the session on time. Counts as **1.0** attended session.
2. **`Late`**: The student attended the session after the grace period. Counts as **1.0** attended session (with status logged for faculty review).
3. **`Absent`**: The student failed to attend without prior authorization. Counts as **0.0** attended sessions and penalizes the attendance ratio.
4. **`Excused`**: The student had an approved institutional, athletic, or medical leave.
   - **Academic Standard Rule**: Excused sessions are **deducted from the total evaluated sessions** (the denominator) so students are **not penalized** for authorized leaves.

### Formulas
$$\text{Attended Sessions} = \text{Present Count} + \text{Late Count}$$

$$\text{Evaluated Sessions} = \text{Present Count} + \text{Late Count} + \text{Absent Count}$$

$$\text{Attendance Percentage} = \begin{cases} 
\text{ROUND}\left(\frac{\text{Attended Sessions}}{\text{Evaluated Sessions}} \times 100, 2\right) & \text{if } \text{Evaluated Sessions} > 0 \\
\text{null} & \text{if } \text{Evaluated Sessions} = 0 \text{ (including when all records are Excused or 0 records exist)}
\end{cases}$$

### Eligibility Status Rubric
- **Default Threshold**: **`75.00%`** (configurable via `?threshold=X` query parameter).
- **`Eligible`**: $\text{Evaluated Sessions} > 0 \text{ and } \text{Attendance Percentage} \ge \text{Threshold}$
- **`Low Attendance / Ineligible`**: $\text{Evaluated Sessions} > 0 \text{ and } \text{Attendance Percentage} < \text{Threshold}$
- **`Not Evaluated`**: $\text{Evaluated Sessions} = 0$ (all records are Excused or no records marked)

---

## Module 1: Attendance Session Management

Base paths: `/api/attendance/sessions` and `/api/attendance-sessions`

### 1. Create Attendance Session
- **Method & URL**: `POST /api/attendance/sessions`
- **Request Body**:
  ```json
  {
    "semester_subject_id": 1,
    "session_date": "2025-09-01",
    "session_time": "09:30:00",
    "topic_covered": "Introduction to Operating Systems",
    "session_type": "Lecture"
  }
  ```
- **Validation Rules**:
  - `semester_subject_id`: Required positive integer.
  - `session_date`: Required string in `YYYY-MM-DD` format.
  - `session_time`: Optional time in `HH:MM` or `HH:MM:SS` format.
  - `topic_covered`: Optional string, max 255 characters.
  - `session_type`: Optional enum: `'Lecture'`, `'Lab'`, `'Tutorial'` (default `'Lecture'`).
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Attendance session created successfully.",
    "data": {
      "session_id": 1,
      "semester_subject_id": 1,
      "session_date": "2025-09-01",
      "session_time": "09:30:00",
      "topic_covered": "Introduction to Operating Systems",
      "session_type": "Lecture",
      "subject_id": 1,
      "subject_code": "CS402",
      "subject_name": "Operating Systems",
      "semester_id": 1,
      "term_name": "Semester 1",
      "semester_number": 1,
      "year_name": "AY-2025-26"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: Validation failure.
  - `404 Not Found`: Semester-subject offering not found.
  - `409 Conflict`: Session already exists for this subject offering on this date and time.

### 2. Get All Attendance Sessions
- **Method & URL**: `GET /api/attendance/sessions`
- **Query Parameters (Optional)**:
  - `semester_subject_id`: Filter by subject offering.
  - `semester_id`: Filter by semester.
  - `session_date`: Filter by date (`YYYY-MM-DD`).
  - `session_type`: Filter by type (`Lecture`, `Lab`, `Tutorial`).
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "count": 4,
    "data": [
      {
        "session_id": 1,
        "session_date": "2025-09-01",
        "session_time": "09:30:00",
        "topic_covered": "Introduction to Operating Systems",
        "session_type": "Lecture",
        "subject_code": "CS402",
        "subject_name": "Operating Systems",
        "total_records_marked": 30
      }
    ]
  }
  ```

### 3. Get Attendance Session by ID
- **Method & URL**: `GET /api/attendance/sessions/:id`
- **Response (`200 OK`)**: Returns session details with metadata.
- **Error Responses**:
  - `404 Not Found`: Session ID not found.

### 4. Get Sessions by Subject Offering
- **Method & URL**: `GET /api/attendance/sessions/semester-subject/:semester_subject_id`
- **Response (`200 OK`)**: Returns chronological list of class sessions for that subject offering.

### 5. Update Attendance Session
- **Method & URL**: `PUT /api/attendance/sessions/:id`
- **Request Body**: Any updatable field (`session_date`, `session_time`, `topic_covered`, `session_type`, `semester_subject_id`).
- **Database Trigger Guard**: Trigger `trg_before_update_attendance_sessions` prevents reassigning session to a different semester if active attendance records exist.
- **Response (`200 OK`)**: Returns updated session object.
- **Error Responses**:
  - `400 Bad Request`: Trigger or validation error.
  - `409 Conflict`: Duplicate date/time conflict with another session.

### 6. Delete Attendance Session
- **Method & URL**: `DELETE /api/attendance/sessions/:id`
- **Integrity Guard**: Deletion is blocked if attendance records exist.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "message": "Attendance session (ID 1) deleted successfully."
  }
  ```
- **Error Responses**:
  - `409 Conflict`: Cannot delete session because dependent attendance records exist.

---

## Module 2: Attendance Record Management

Base paths: `/api/attendance/records` and `/api/attendance-records`

### 1. Mark Attendance for Student
- **Method & URL**: `POST /api/attendance/records`
- **Request Body**:
  ```json
  {
    "session_id": 1,
    "enrollment_id": 1,
    "status": "Present",
    "remarks": "On time"
  }
  ```
- **Validation Rules**:
  - `session_id`: Required positive integer.
  - `enrollment_id`: Required positive integer.
  - `status`: Optional enum: `'Present'`, `'Absent'`, `'Late'`, `'Excused'` (default `'Present'`).
  - `remarks`: Optional string, max 255 characters.
- **Trigger Enforcement (`trg_before_insert_attendance_records`)**:
  - Validates that the student's enrollment semester matches the attendance session's subject offering semester.
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Attendance recorded successfully.",
    "data": {
      "attendance_id": 1,
      "session_id": 1,
      "enrollment_id": 1,
      "status": "Present",
      "remarks": "On time",
      "session_date": "2025-09-01",
      "roll_number": "STU2025001",
      "first_name": "Charlie",
      "last_name": "Brown"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: Trigger rejection (`Student semester enrollment does not match attendance session semester offering`).
  - `404 Not Found`: Session or enrollment not found.
  - `409 Conflict`: Duplicate record: attendance already recorded for this student and session.

### 1A. Bulk Save / Update Attendance Roll Call
- **Method & URL**: `POST /api/attendance/records/bulk` (or `/api/attendance-records/bulk`)
- **Authorization**: `Admin`, `Teacher` (only for sessions belonging to offerings assigned to the authenticated Teacher; otherwise returns `403 Forbidden`).
- **Description**: Atomically creates or updates roll-call attendance records for one session inside a MySQL transaction with per-row savepoints (`SAVEPOINT sp_att_batch`).
- **Request Body**:
  ```json
  {
    "session_id": 1,
    "entries": [
      { "enrollment_id": 1, "status": "Present", "remarks": "On time" },
      { "enrollment_id": 2, "status": "Excused", "remarks": "Medical leave" }
    ]
  }
  ```
- **Validation Rules**:
  - `session_id`: Required positive integer.
  - `entries`: Non-empty array (max `200` items). Each item requires positive `enrollment_id`, `status` in `['Present', 'Absent', 'Late', 'Excused']`, and optional `remarks` (<= 255 chars).
  - Enforces matching enrollment `semester_id` and database triggers (`trg_before_insert_attendance_records` / `trg_before_update_attendance_records`).
- **Response Codes**:
  - `200 OK` (`status: "success"`): All roll-call entries saved (`created_count`, `updated_count`).
  - `207 Multi-Status` (`status: "partial"`): Partial save with `succeeded` and `failed` arrays.
  - `400 Bad Request` (`status: "error"`): Validation failure or all entries failed.
  - `403 Forbidden`: Teacher attempted bulk roll call for an unassigned offering.

### 2. Get All Attendance Records
- **Method & URL**: `GET /api/attendance/records`
- **Query Parameters**: `session_id`, `enrollment_id`, `student_id`, `status`, `semester_subject_id`.
- **Response (`200 OK`)**: Returns records list joined with student, session, and subject data.

### 3. Get Attendance Record by ID
- **Method & URL**: `GET /api/attendance/records/:id`
- **Response (`200 OK`)**: Returns individual record details.

### 4. Get Attendance Records by Student
- **Method & URL**: `GET /api/attendance/records/student/:student_id`
- **Response (`200 OK`)**: Returns all historical attendance entries for that student across all semesters.

### 5. Get Attendance Records by Session
- **Method & URL**: `GET /api/attendance/records/session/:session_id`
- **Response (`200 OK`)**: Returns class attendance roster for that session ordered by roll number.

### 6. Update Attendance Record
- **Method & URL**: `PUT /api/attendance/records/:id`
- **Request Body**:
  ```json
  {
    "status": "Excused",
    "remarks": "Medical certificate submitted"
  }
  ```
- **Response (`200 OK`)**: Returns updated record.

### 7. Delete Attendance Record
- **Method & URL**: `DELETE /api/attendance/records/:id`
- **Response (`200 OK`)**: Deletes attendance entry.

---

## Module 3: Attendance Analytics & Defaulters Reporting

Base path: `/api/attendance/analytics`

### 1. Student Overall Attendance
- **Method & URL**: `GET /api/attendance/analytics/student/:student_id/overall`
- **Query Parameters**: `threshold` (optional, default `75`).
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "student": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "first_name": "Charlie",
      "last_name": "Brown"
    },
    "summary": {
      "total_records_marked": 4,
      "present_count": 1,
      "late_count": 1,
      "absent_count": 1,
      "excused_count": 1,
      "attended_count": 2,
      "attendance_percentage": 66.67,
      "threshold_percentage": 75.00,
      "eligibility_status": "Low Attendance / Ineligible",
      "calculation_rule": "Percentage = ((Present + Late) / (Present + Late + Absent)) * 100. Excused sessions are excluded from denominator."
    },
    "semester_breakdown": [
      {
        "semester_id": 1,
        "term_name": "Semester 1",
        "total_records_marked": 4,
        "present_count": 1,
        "late_count": 1,
        "absent_count": 1,
        "excused_count": 1,
        "attended_count": 2,
        "attendance_percentage": 66.67,
        "eligibility_status": "Low Attendance / Ineligible"
      }
    ],
    "subject_breakdown": [
      {
        "subject_code": "CS402",
        "subject_name": "Operating Systems Internals",
        "total_records_marked": 4,
        "present_count": 1,
        "late_count": 1,
        "absent_count": 1,
        "excused_count": 1,
        "attended_count": 2,
        "attendance_percentage": 66.67,
        "eligibility_status": "Low Attendance / Ineligible"
      }
    ]
  }
  ```

### 2. Student Semester Attendance
- **Method & URL**: `GET /api/attendance/analytics/student/:student_id/semester/:semester_id`
- **Query Parameters**: `threshold` (optional, default `75`).
- **Response (`200 OK`)**: Returns term summary, subject attendance breakdown, and individual session attendance entries.

### 3. Subject Offering Class Attendance
- **Method & URL**: `GET /api/attendance/analytics/semester-subject/:semester_subject_id`
- **Query Parameters**: `threshold` (optional, default `75`).
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "subject_offering": {
      "semester_subject_id": 1,
      "subject_code": "CS402",
      "subject_name": "Operating Systems Internals",
      "term_name": "Semester 1"
    },
    "class_summary": {
      "total_students_enrolled": 30,
      "total_sessions_conducted": 24,
      "total_records_marked": 720,
      "present_count": 550,
      "late_count": 45,
      "absent_count": 105,
      "excused_count": 20,
      "class_average_percentage": 85.00,
      "threshold_percentage": 75.00,
      "low_attendance_count": 3
    },
    "students": [...],
    "low_attendance_students": [...]
  }
  ```

### 4. Low-Attendance Defaulters List
- **Method & URL**: `GET /api/attendance/analytics/low-attendance`
- **Query Parameters**:
  - `threshold`: Cutoff percentage (default `75`, e.g. `?threshold=60`).
  - `semester_id`: Optional filter by semester.
  - `semester_subject_id`: Optional filter by subject offering.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "threshold_percentage": 75,
    "defaulters_count": 2,
    "data": [
      {
        "student_id": 2,
        "roll_number": "STU2025002",
        "first_name": "Diana",
        "last_name": "Prince",
        "email": "diana@univ.edu",
        "subject_code": "CS402",
        "total_records_marked": 4,
        "present_count": 1,
        "late_count": 0,
        "absent_count": 3,
        "excused_count": 0,
        "attended_count": 1,
        "attendance_percentage": 25.00,
        "eligibility_status": "Low Attendance / Ineligible"
      }
    ]
  }
  ```

---

## Database Triggers Protecting Attendance Integrity

| Trigger Name | Table | Event | Action & Integrity Protection |
|:-------------|:------|:------|:------------------------------|
| `trg_before_insert_attendance_records` | `attendance_records` | `BEFORE INSERT` | Ensures student semester enrollment matches attendance session subject offering semester. |
| `trg_before_update_attendance_records` | `attendance_records` | `BEFORE UPDATE` | Ensures student semester enrollment matches attendance session subject offering semester on updates. |
| `trg_before_update_attendance_sessions` | `attendance_sessions` | `BEFORE UPDATE` | Prevents changing session `semester_subject_id` if existing attendance records would become inconsistent with the new semester. |

---

## Test Execution Guide

Execute the automated integration test suite:
```bash
npm run test:attendance-api
```

This suite executes **44 automated test assertions** covering:
- Attendance session creation, duplicate conflict rejection, and enum validations.
- Attendance marking across all 4 statuses (`Present`, `Absent`, `Late`, `Excused`).
- Foreign-key deletion guards.
- Database trigger enforcement against cross-semester attendance contamination.
- SQL aggregation correctness for student, subject, and class attendance percentages.
- Defaulter filtering at variable thresholds (e.g., 75% vs 50%).
- Concludes with an assertion that all 10 database tables have 0 residual rows.
