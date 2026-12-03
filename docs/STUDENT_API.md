# Student Management REST API Documentation

Base URL: `http://localhost:5000/api/students`

All endpoints require JWT authentication (`Authorization: Bearer <token>`), enforce role-based access control (RBAC), and use parameterized SQL queries to prevent SQL injection. Multi-table mutations (`POST`, `PUT`, `DELETE`) execute inside MySQL ACID transactions.

---

## Endpoints Summary

| Method | Endpoint | Access | Description | Status Codes |
| :--- | :--- | :--- | :--- | :--- |
| **POST** | `/api/students` | Admin | Register a new student profile (with optional user account linkage/provisioning) | `201`, `400`, `401`, `403`, `404`, `409` |
| **GET** | `/api/students` | Admin, Teacher | Retrieve students with search, status/account/year/gender filters, sorting, pagination & stats | `200`, `401`, `403`, `500` |
| **GET** | `/api/students/unlinked-users` | Admin | Retrieve active unlinked `Student` user accounts for linkage | `200`, `401`, `403`, `500` |
| **GET** | `/api/students/:id` | Admin, Teacher, Student | Retrieve student details, enrollments, subject offerings, performance, attendance & dependency counts | `200`, `400`, `401`, `403`, `404` |
| **PUT** | `/api/students/:id` | Admin | Update student profile information and linked user account activity status | `200`, `400`, `401`, `403`, `404`, `409` |
| **DELETE** | `/api/students/:id` | Admin | Safely delete unreferenced student profile (blocks if enrollments, marks, or attendance exist; preserves user account) | `200`, `400`, `401`, `403`, `404`, `409` |

---

## 1. Add New Student

- **Endpoint**: `POST /api/students`
- **Description**: Creates a new student record in MySQL `students` table.
- **Request Body**:
  ```json
  {
    "roll_number": "STU2025001",
    "first_name": "Aditi",
    "last_name": "Sharma",
    "email": "aditi.sharma@example.com",
    "phone": "9876543210",
    "date_of_birth": "2004-05-15",
    "gender": "Female",
    "admission_date": "2025-08-01",
    "status": "Active"
  }
  ```
  - `roll_number` *(required)*: Unique student identification string (max 30 characters).
  - `first_name` *(required)*: First name (max 50 characters).
  - `last_name` *(required)*: Last name (max 50 characters).
  - `email` *(required)*: Unique valid email address (max 100 characters).
  - `phone` *(optional)*: Contact phone number (max 20 characters).
  - `date_of_birth` *(optional)*: Birthdate in `YYYY-MM-DD` format.
  - `gender` *(optional)*: `'Male'`, `'Female'`, or `'Other'`.
  - `admission_date` *(required)*: Date of admission in `YYYY-MM-DD` format.
  - `status` *(optional)*: `'Active'`, `'Inactive'`, `'Graduated'`, or `'Suspended'` (defaults to `'Active'`).

- **Success Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Student created successfully",
    "data": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "first_name": "Aditi",
      "last_name": "Sharma",
      "email": "aditi.sharma@example.com",
      "phone": "9876543210",
      "date_of_birth": "2004-05-15T00:00:00.000Z",
      "gender": "Female",
      "admission_date": "2025-08-01T00:00:00.000Z",
      "status": "Active",
      "created_at": "2026-11-30T07:05:00.000Z",
      "updated_at": "2026-11-30T07:05:00.000Z"
    }
  }
  ```

- **Conflict Response (`409 Conflict`)**:
  ```json
  {
    "status": "error",
    "message": "Student with this roll number 'STU2025001' already exists."
  }
  ```

- **Validation Error (`400 Bad Request`)**:
  ```json
  {
    "status": "error",
    "message": "Validation failed",
    "errors": [
      "first_name is required and cannot be empty.",
      "email format is invalid. Please provide a valid email address."
    ]
  }
  ```

---

## 2. Get All Students

- **Endpoint**: `GET /api/students`
- **Query Parameters**:
  - `search` *(optional)*: Substring search across `student_id`, `roll_number`, `first_name`, `last_name`, full name, `email`, and `phone`.
  - `status` *(optional)*: Filter by academic status (`Active`, `Inactive`, `Graduated`, `Suspended`).
  - `account_status` *(optional)*: Filter by authentication account status (`all`, `active`, `inactive`, `linked`, `unlinked`).
  - `admission_year` *(optional)*: Filter by 4-digit year of `admission_date` (e.g. `2025`).
  - `gender` *(optional)*: Filter by gender (`Male`, `Female`, `Other`).
  - `sort` *(optional)*: `id-asc` (default), `id-desc`, `roll-asc`, `roll-desc`, `name-asc`, `name-desc`, `date-desc`, `date-asc`, `enrollments-desc`, `status-asc`.
  - `page` *(optional, default: 1)*: Page number.
  - `limit` *(optional, default: 50, max: 100)*: Items per page.
- **Example Request**: `GET /api/students?status=Active&page=1&limit=10`
- **Success Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "data": {
      "students": [
        {
          "student_id": 1,
          "roll_number": "STU2025001",
          "first_name": "Aditi",
          "last_name": "Sharma",
          "email": "aditi.sharma@example.com",
          "phone": "9876543210",
          "date_of_birth": "2004-05-15T00:00:00.000Z",
          "gender": "Female",
          "admission_date": "2025-08-01T00:00:00.000Z",
          "status": "Active",
          "created_at": "2026-11-30T07:05:00.000Z",
          "updated_at": "2026-11-30T07:05:00.000Z"
        }
      ],
      "pagination": {
        "total": 1,
        "page": 1,
        "limit": 10,
        "totalPages": 1
      }
    }
  }
  ```

---

## 3. Get Student by ID

- **Endpoint**: `GET /api/students/:id`
- **Example Request**: `GET /api/students/1`
- **Success Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "data": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "first_name": "Aditi",
      "last_name": "Sharma",
      "email": "aditi.sharma@example.com",
      "phone": "9876543210",
      "date_of_birth": "2004-05-15T00:00:00.000Z",
      "gender": "Female",
      "admission_date": "2025-08-01T00:00:00.000Z",
      "status": "Active",
      "created_at": "2026-11-30T07:05:00.000Z",
      "updated_at": "2026-11-30T07:05:00.000Z"
    }
  }
  ```

- **Not Found Response (`404 Not Found`)**:
  ```json
  {
    "status": "error",
    "message": "Student with ID 999999 not found."
  }
  ```

- **Invalid ID Response (`400 Bad Request`)**:
  ```json
  {
    "status": "error",
    "message": "Invalid student ID parameter. Must be a positive integer."
  }
  ```

---

## 4. Update Student Details

- **Endpoint**: `PUT /api/students/:id`
- **Description**: Updates one or more attributes of an existing student. Enforces uniqueness on `roll_number` and `email` across other records.
- **Request Body** *(provide at least one field)*:
  ```json
  {
    "first_name": "Aditi",
    "last_name": "Sharma",
    "phone": "9123456780",
    "status": "Inactive"
  }
  ```

- **Success Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "message": "Student updated successfully",
    "data": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "first_name": "Aditi",
      "last_name": "Sharma",
      "email": "aditi.sharma@example.com",
      "phone": "9123456780",
      "date_of_birth": "2004-05-15T00:00:00.000Z",
      "gender": "Female",
      "admission_date": "2025-08-01T00:00:00.000Z",
      "status": "Inactive",
      "created_at": "2026-11-30T07:05:00.000Z",
      "updated_at": "2026-11-30T07:06:00.000Z"
    }
  }
  ```

- **Conflict Response (`409 Conflict`)**:
  ```json
  {
    "status": "error",
    "message": "Another student already exists with the specified roll number or email."
  }
  ```

---

## 5. Delete Student

- **Endpoint**: `DELETE /api/students/:id`
- **Description**: Deletes a student only when no dependent academic records exist. Explicitly checks `student_semesters` enrollments, `marks` records, and `attendance_records` before deletion. Never cascade-deletes academic history and preserves any linked `users` authentication account (`users.student_id` is set to `NULL` via `ON DELETE SET NULL`).
- **Example Request**: `DELETE /api/students/1`

- **Success Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "message": "Student 'Aditi Sharma' (ID: 1) deleted successfully. Associated user account preserved.",
    "data": {
      "student_id": 1,
      "roll_number": "STU2025001",
      "user_account_preserved": true
    }
  }
  ```

- **Academic Integrity Protection Rejection (`409 Conflict`)**:
  ```json
  {
    "status": "error",
    "message": "Cannot delete student: Found 1 semester enrollment(s), 2 assessment mark record(s), 5 attendance record(s). Academic history cannot be deleted. Consider setting the student's academic status to 'Inactive' instead.",
    "dependencies": {
      "enrollments": 1,
      "marks": 2,
      "attendance_records": 5
    }
  }
  ```

---

## 6. Self-Scoped Student Portal APIs (`/api/student/*`)

For authenticated `Student` sessions (`authorize('Student')`), zero-parameter self-scoped endpoints derive identity exclusively from `req.user.student_id` (ignoring any supplied `student_id` query/body fields and never exposing `password_hash` or `token_version`):

- `GET /api/student/overview` — Enrolled subjects count, current semester, assessments completed, overall attendance, recent marks, and subject summary.
- `GET /api/student/courses` — Student's enrolled semesters and course offerings (supports `?semester_id=`, `?academic_year_id=`, `?search=`).
- `GET /api/student/marks` — Subject-wise summaries and assessment-wise results separating `Graded` scores (including `0.00`) from `Pending` evaluations.
- `GET /api/student/attendance` — Subject-wise attendance summaries (Excused excluded; `"Not Evaluated"` when evaluated sessions are `0`) and read-only session logs.
- `GET /api/student/analytics` — Subject marks comparison, chronological assessment trends, attendance comparison, and semester rollups.
- `GET /api/student/profile` — Safe read-only student profile and linked account status.

- **Not Found Response (`404 Not Found`)**:
  ```json
  {
    "status": "error",
    "message": "Student with ID 1 not found."
  }
  ```
