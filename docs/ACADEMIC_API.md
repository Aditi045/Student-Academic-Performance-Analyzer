# Academic Management REST API Documentation

This document specifies the RESTful endpoints for managing academic entities in the **Student Academic Performance Analyzer**:
1. Academic Years (`/api/academic-years`)
2. Semesters (`/api/semesters`)
3. Subjects / Courses (`/api/subjects`)
4. Semester-Subject Offerings (`/api/semester-subjects`)
5. Student Semester Enrollments (`/api/enrollments`)

All APIs accept and return JSON (`Content-Type: application/json`), use parameterized SQL queries against MySQL `student_performance_db`, and are protected by relational foreign-key integrity checks.

---

## Module A: Academic Years

Base path: `/api/academic-years`

### 1. Create Academic Year
- **Method & URL**: `POST /api/academic-years`
- **Request Body**:
  ```json
  {
    "year_name": "2025-2026",
    "start_date": "2025-08-01",
    "end_date": "2026-06-30"
  }
  ```
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Academic year created successfully",
    "data": {
      "year_id": 1,
      "year_name": "2025-2026",
      "start_date": "2025-08-01T00:00:00.000Z",
      "end_date": "2026-06-30T00:00:00.000Z",
      "created_at": "2026-11-30T07:14:00.000Z",
      "updated_at": "2026-11-30T07:14:00.000Z"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: `end_date` must be strictly after `start_date` or invalid date format.
  - `409 Conflict`: Academic year with this name already exists.

### 2. Get All Academic Years
- **Method & URL**: `GET /api/academic-years`
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "data": [
      {
        "year_id": 1,
        "year_name": "2025-2026",
        "start_date": "2025-08-01T00:00:00.000Z",
        "end_date": "2026-06-30T00:00:00.000Z"
      }
    ]
  }
  ```

### 3. Get Academic Year by ID
- **Method & URL**: `GET /api/academic-years/:id`
- **Response (`200 OK`)**: Single academic year object.
- **Error Response**: `404 Not Found` if the ID does not exist.

### 4. Update Academic Year
- **Method & URL**: `PUT /api/academic-years/:id`
- **Request Body**:
  ```json
  {
    "year_name": "2025-2026 (Updated)"
  }
  ```
- **Response (`200 OK`)**: Updated academic year object.

### 5. Delete Academic Year
- **Method & URL**: `DELETE /api/academic-years/:id`
- **Integrity Rule**: Foreign-key protected. Rejects with `409 Conflict` if any semesters exist under this academic year.
- **Response (`200 OK`)**:
  ```json
  {
    "status": "success",
    "message": "Academic year '2025-2026' (ID: 1) deleted successfully.",
    "data": { "year_id": 1 }
  }
  ```

---

## Module B: Semesters

Base path: `/api/semesters`

### 1. Create Semester
- **Method & URL**: `POST /api/semesters`
- **Request Body**:
  ```json
  {
    "academic_year_id": 1,
    "semester_number": 1,
    "term_name": "Fall Semester 2025",
    "start_date": "2025-08-01",
    "end_date": "2025-12-31"
  }
  ```
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Semester created successfully",
    "data": {
      "semester_id": 1,
      "academic_year_id": 1,
      "year_name": "2025-2026",
      "semester_number": 1,
      "term_name": "Fall Semester 2025",
      "start_date": "2025-08-01T00:00:00.000Z",
      "end_date": "2025-12-31T00:00:00.000Z"
    }
  }
  ```
- **Error Responses**:
  - `404 Not Found`: If `academic_year_id` does not exist.
  - `409 Conflict`: If `semester_number` already exists under the same academic year.

### 2. Get All Semesters
- **Method & URL**: `GET /api/semesters?academic_year_id=1`
- **Response (`200 OK`)**: Array of semesters including joined `year_name`.

### 3. Get Semester by ID
- **Method & URL**: `GET /api/semesters/:id`
- **Response (`200 OK`)**: Single semester details.

### 4. Update Semester
- **Method & URL**: `PUT /api/semesters/:id`
- **Request Body**: Fields to update (`term_name`, `start_date`, `end_date`, `semester_number`).
- **Response (`200 OK`)**: Updated semester object.

### 5. Delete Semester
- **Method & URL**: `DELETE /api/semesters/:id`
- **Integrity Rule**: Rejects with `409 Conflict` if any course offerings (`semester_subjects`) or student enrollments (`student_semesters`) exist in this semester.
- **Response (`200 OK`)**: Confirmation of deletion.

---

## Module C: Subjects / Courses

Base path: `/api/subjects`

### 1. Create Subject
- **Method & URL**: `POST /api/subjects`
- **Request Body**:
  ```json
  {
    "subject_code": "CS301",
    "subject_name": "Database Management Systems",
    "credits": 4.0,
    "department": "Computer Science"
  }
  ```
- **Response (`201 Created`)**:
  ```json
  {
    "status": "success",
    "message": "Subject created successfully",
    "data": {
      "subject_id": 1,
      "subject_code": "CS301",
      "subject_name": "Database Management Systems",
      "credits": "4.0",
      "department": "Computer Science"
    }
  }
  ```
- **Error Responses**:
  - `400 Bad Request`: `credits` outside `0.1` to `10.0` or missing fields.
  - `409 Conflict`: Subject with `subject_code` already exists.

### 2. Get All Subjects
- **Method & URL**: `GET /api/subjects?department=Computer Science&search=Database`
- **Response (`200 OK`)**: Array of matching subjects.

### 3. Get Subject by ID
- **Method & URL**: `GET /api/subjects/:id`
- **Response (`200 OK`)**: Single subject details.

### 4. Update Subject
- **Method & URL**: `PUT /api/subjects/:id`
- **Request Body**: Fields to update (`subject_name`, `credits`, `department`, `subject_code`).
- **Response (`200 OK`)**: Updated subject object.

### 5. Delete Subject
- **Method & URL**: `DELETE /api/subjects/:id`
- **Integrity Rule**: Rejects with `409 Conflict` if the subject is assigned to any semester offering (`semester_subjects`).
- **Response (`200 OK`)**: Deletion confirmation.

---

## Module D: Semester Subjects (Course Offerings)

Base path: `/api/semester-subjects`

### 1. Assign Subject to a Semester (Create Course Offering)
- **Method & URL**: `POST /api/semester-subjects` *(Admin only)*
- **Request Body**:
  ```json
  {
    "academic_year_id": 1,
    "semester_id": 1,
    "subject_id": 1,
    "teacher_id": 16,
    "faculty_name": "Prof. Alan Turing"
  }
  ```
  - `academic_year_id` (optional) validates that `semester_id` belongs to the selected academic year.
  - `teacher_id` (optional) references `teachers(teacher_id)` and auto-resolves `faculty_name` if not explicitly overridden.
- **Response (`201 Created`)**: Returns full joined offering record (`semester_subject_id`, term details, subject details, `teacher_id`, `teacher_code`, `teacher_first_name`, `teacher_last_name`, `teacher_department`, `faculty_name`, `enrollment_count`, `assessment_count`, `session_count`).
- **Error Responses**:
  - `400 Bad Request`: If `semester_id` does not belong to `academic_year_id`.
  - `404 Not Found`: If `semester_id`, `subject_id`, or `teacher_id` does not exist.
  - `409 Conflict`: If the subject is already assigned to this semester (`UNIQUE(semester_id, subject_id)`).

### 2. List & Search Course Offerings
- **Method & URL**: `GET /api/semester-subjects`
- **Role Scoping**: `Admin` sees all offerings; `Teacher` sees only offerings assigned via `teacher_id`; `Student` sees only offerings in semesters where they are enrolled (with peer `enrollment_count`, `teacher_email`, and `stats.enrolled_students` omitted).
- **Supported Query Parameters**:
  - Filtering: `semester_id`, `academic_year_id`, `department`, `teacher_id` (`all`, numeric ID, or `unassigned`), `search` (matches ID, subject code, subject name, faculty name, teacher code/name, term/year name)
  - Sorting (`sort`): `term-desc`, `code-asc`, `code-desc`, `credits-desc`, `id-desc`
  - Pagination: Pass `paginate=1` (or `true`) with optional `page` and `limit` (capped at `100`). Without `paginate=1`, returns `data` as an array for backwards compatibility.
- **Paginated Response (`200 OK`)**: `{ status: "success", data: { offerings, pagination: { total, page, limit, totalPages }, stats: { total_offerings, assigned_teachers, unassigned_offerings, enrolled_students } } }`.

### 3. View Semester-Subject Offering Details
- **Method & URL**: `GET /api/semester-subjects/:id`
- **Role Scoping**: `Teacher` receives `403` if unassigned; `Student` receives `403` if not enrolled in the offering's semester, and peer `enrolled_students`, `enrollment_count`, `teacher_email`, and `dependency_counts` are omitted.
- **Response (`200 OK`)**: Complete offering metadata plus `dependency_counts` (`{ assessments, attendance_sessions, marks, attendance_records }`) and `enrolled_students` enrolled in that semester (Admin/Teacher only).

### 4. Update Course Offering / Reassign Teacher
- **Method & URL**: `PUT /api/semester-subjects/:id` *(Admin only)*
- **Request Body**: `{ "academic_year_id"?: number, "semester_id"?: number, "subject_id"?: number, "teacher_id"?: number|null, "faculty_name"?: string|null }`
- **Integrity Rule**: Reassigning `teacher_id` / `faculty_name` is always permitted. Changing `semester_id` or `subject_id` is blocked with `409 Conflict` when historical assessments, attendance sessions, marks, or attendance records exist (enforced both in controller transaction and MySQL trigger `trg_before_update_semester_subjects`).

### 5. Remove Semester-Subject Offering
- **Method & URL**: `DELETE /api/semester-subjects/:id` *(Admin only)*
- **Integrity Rule**: Rejects with `409 Conflict` (including structured `dependencies` counts) if any assessments, marks, attendance sessions, or attendance records reference the offering.
- **Response (`200 OK`)**: Removal confirmation.

---

## Module E: Student Semester Enrollments

Base path: `/api/enrollments`

### 1. Enroll Student in a Semester
- **Method & URL**: `POST /api/enrollments` *(Admin only)*
- **Request Body**:
  ```json
  {
    "student_id": 1,
    "semester_id": 1,
    "academic_year_id": 1,
    "enrollment_date": "2025-08-05",
    "enrollment_status": "Enrolled"
  }
  ```
- **Validation & Business Rules**:
  - Student must have `status = 'Active'`; returns `400 Bad Request` for `Inactive`, `Graduated`, or `Suspended` students.
  - `academic_year_id` (if provided) must match the semester's academic year (`400 Bad Request` otherwise).
  - Duplicate `(student_id, semester_id)` rejected with `409 Conflict`.
- **Response (`201 Created`)**: Returns created enrollment with student & term metadata plus derived `offering_count`.

### 2. Bulk Enroll Students in a Semester
- **Method & URL**: `POST /api/enrollments/bulk` *(Admin only)*
- **Request Body**:
  ```json
  {
    "student_ids": [1, 2, 3],
    "semester_id": 1,
    "academic_year_id": 1,
    "enrollment_date": "2025-08-05",
    "enrollment_status": "Enrolled"
  }
  ```
- **Transactional Partial-Success Semantics (Per-Row Savepoints)**:
  - Validates target semester & year consistency inside a database transaction (`400`/`404` on invalid target semester).
  - Isolates each candidate student insert with MySQL `SAVEPOINT sp_stu_batch` (`RELEASE SAVEPOINT` on success; `ROLLBACK TO SAVEPOINT` on constraint/trigger failure), ensuring valid enrollments commit cleanly without rolling back or silently skipping failed items.
  - Evaluates each student ID without silently skipping failures, returning `201 Created` (all succeeded), `207 Multi-Status` (partial success), or `400`/`409` (all failed).
  - Response `data` includes `semester`, `summary` (`requested`, `succeeded_count`, `failed_count`), `succeeded` array, and `failed` array with machine codes (`NOT_FOUND`, `INACTIVE_STUDENT`, `DUPLICATE_ENROLLMENT`, `DUPLICATE_IN_REQUEST`) and human-readable `reason`.

### 3. View All / Paginated Enrollments
- **Method & URL**: `GET /api/enrollments`
- **Supported Query Parameters**: `student_id`, `semester_id`, `academic_year_id`, `status` (`Enrolled`/`Completed`/`Dropped`), `search`, `sort` (`term-desc`, `date-desc`, `date-asc`, `roll-asc`, `roll-desc`, `name-asc`, `id-desc`), `paginate=1`, `page`, `limit`.
- **Response (`200 OK`)**: Array when unpaginated; `{ enrollments, pagination, stats: { total_enrollments, active_enrolled, completed_count, dropped_count, semesters_covered } }` when `paginate=1`.

### 4. View Enrollment Details & Derived Subject Eligibility
- **Method & URL**: `GET /api/enrollments/:id` *(Admin, Teacher in semester, or Student owner)*
- **Response (`200 OK`)**: Enrollment record plus `semester_offerings` (derived from `semester_subjects` for `semester_id`) and `dependency_counts` (`{ marks, attendance_records }`).

### 5. View Enrollments for a Particular Student
- **Method & URL**: `GET /api/enrollments/student/:studentId` *(Admin, Teacher in student's term, or Student owner)*
- **Response (`200 OK`)**: `{ student, enrollments }`.

### 6. Update Enrollment
- **Method & URL**: `PUT /api/enrollments/:id` *(Admin only)*
- **Request Body**: `{ "semester_id"?: number, "academic_year_id"?: number, "enrollment_date"?: "YYYY-MM-DD", "enrollment_status"?: "Enrolled"|"Completed"|"Dropped" }`
- **Trigger Integrity**: If `semester_id` is changed, validates `academic_year_id` & duplicates, and MySQL trigger `trg_before_update_student_semesters` verifies no existing marks or attendance records depend on the enrollment (`409 Conflict` if violated).
- **Response (`200 OK`)**: Updated enrollment record.

### 7. Delete Enrollment
- **Method & URL**: `DELETE /api/enrollments/:id` *(Admin only)*
- **Integrity Rule**: Rejects with `409 Conflict` (including `dependencies: { marks, attendance_records }`) if student has marks or attendance records in this semester.
- **Response (`200 OK`)**: Deletion confirmation.
