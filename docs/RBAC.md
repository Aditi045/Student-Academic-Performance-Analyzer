# Role-Based Access Control (RBAC) & Record-Level Authorization Specification

**Project:** Student Academic Performance Analyzer  
**Phase:** 6 — Authentication and Role-Based Access Control (RBAC)  
**Task:** 5 — API Protection and Record-Level Authorization  
**Status:** Implemented & Verified (100% Automated Test Pass Rate)

---

## 1. Architectural Overview

The Student Academic Performance Analyzer enforces a multi-layered security architecture comprising:
1. **Network & Transport Layer:** JSON payload validation, CORS configuration, and brute-force login rate limiting (in-memory sliding window).
2. **Authentication Layer (`authenticate` middleware):** Cryptographic verification of JWT Bearer tokens signed with HMAC-SHA256, active account checks against MySQL `users` table, and real-time token revocation through `token_version` tracking.
3. **Role-Based Authorization Layer (`authorize(...roles)` middleware):** Route-level gatekeeper restricting endpoints to authorized system roles (`Admin`, `Teacher`, `Student`).
4. **Record-Level Authorization Layer (`rbacUtils.js` & Controllers):** SQL-driven ownership and assignment verification ensuring users can only interact with entities they explicitly own or are assigned to teach.
5. **Database Integrity Layer:** Foreign keys with `RESTRICT` deletion rules and 8 MySQL triggers enforcing cross-semester consistency and data integrity.

---

## 2. Role Definitions & Access Policies

### 2.1 Admin
- **Description:** System administrator with complete institutional oversight.
- **Permissions:**
  - Full CRUD operations on Students, Academic Years, Semesters, Subjects, Semester-Subject offerings, and Student Enrollments.
  - Full CRUD operations on Assessments, Marks, Attendance Sessions, and Attendance Records across any subject or semester.
  - Global access to student performance analytics and class-wide attendance analytics.
  - Can view and manage administrative accounts.

### 2.2 Teacher
- **Description:** Academic faculty member assigned to specific semester-subject offerings.
- **Permissions:**
  - Can view all academic years, semesters, and subjects.
  - Can view only assigned semester-subject offerings (`ss.teacher_id = req.user.teacher_id`).
  - Can list only students enrolled in their assigned subject offerings.
  - Can create, view, update, and delete Assessments strictly for their assigned offerings.
  - Can enter, view, and update student Marks strictly for assessments of their assigned offerings and for students enrolled in that semester.
  - Can create, view, and update Attendance Sessions and mark Attendance Records strictly for their assigned offerings.
  - Can view performance analytics and attendance analytics strictly for their assigned offerings.
  - **Forbidden:** Cannot create or delete students, academic years, semesters, subjects, or enrollments. Cannot access or tamper with another teacher's offerings, assessments, marks, sessions, or attendance records.

### 2.3 Student
- **Description:** Enrolled learner accessing personal academic history and standing.
- **Permissions:**
  - Can view only their own student profile (`s.student_id = req.user.student_id`).
  - Can view only their own semester enrollments (`e.student_id = req.user.student_id`).
  - Can view only their own marks and individual mark details.
  - Can view only their own attendance records and attendance percentages.
  - Can view only their own overall and semester-wise academic performance.
  - **Forbidden:** Strict read-only access. Cannot create, modify, or delete any students, academic years, semesters, subjects, offerings, enrollments, assessments, marks, sessions, or attendance records. Cannot view another student's profile, marks, attendance, or performance even by manipulating URL parameters.

---

## 3. Endpoint Authorization Matrix

### 3.1 Authentication Endpoints (`/api/auth`)

| Method | Endpoint | Allowed Roles | Description | Record-Level Check |
|---|---|---|---|---|
| `POST` | `/api/auth/login` | Public | Authenticates credentials, issues JWT | Rate limited; active user validation |
| `POST` | `/api/auth/token-refresh` | Public | Refreshes active token | Validates current `token_version` |
| `GET` | `/api/auth/me` | Authenticated (`Admin`, `Teacher`, `Student`) | Returns current user profile | Self-context (`req.user`) |
| `POST` | `/api/auth/change-password` | Authenticated (`Admin`, `Teacher`, `Student`) | Updates password, revokes older tokens | Increments `token_version` |
| `POST` | `/api/auth/logout` | Authenticated (`Admin`, `Teacher`, `Student`) | Invalidates active token | Increments `token_version` |

### 3.2 Student Management Endpoints (`/api/students`)

| Method | Endpoint | Allowed Roles | Description | Record-Level Check |
|---|---|---|---|---|
| `POST` | `/api/students` | `Admin` | Creates a new student record | None (Admin only) |
| `GET` | `/api/students` | `Admin`, `Teacher` | Lists all students | If Teacher, filters to students enrolled in teacher's offerings |
| `GET` | `/api/students/:id` | `Admin`, `Teacher`, `Student` | Retrieves student profile by ID | `checkStudentAccess`: Student can only view self (`req.user.student_id == id`); Teacher can view if student enrolled in teacher's offering |
| `PUT` | `/api/students/:id` | `Admin` | Updates student profile details | None (Admin only) |
| `DELETE` | `/api/students/:id` | `Admin` | Deletes unreferenced student | Blocked if active enrollments exist |

### 3.3 Academic Management Endpoints

| Resource | Method | Path | Allowed Roles | Description |
|---|---|---|---|---|
| **Academic Years** | `POST`, `PUT`, `DELETE` | `/api/academic-years[/:id]` | `Admin` | Admin-only writes |
| | `GET` | `/api/academic-years[/:id]` | `Admin`, `Teacher`, `Student` | Read-only access for academic calendar |
| **Semesters** | `POST`, `PUT`, `DELETE` | `/api/semesters[/:id]` | `Admin` | Admin-only writes |
| | `GET` | `/api/semesters[/:id]` | `Admin`, `Teacher`, `Student` | Read-only access |
| **Subjects** | `POST`, `PUT`, `DELETE` | `/api/subjects[/:id]` | `Admin` | Admin-only writes |
| | `GET` | `/api/subjects[/:id]` | `Admin`, `Teacher`, `Student` | Read-only catalog |
| **Semester Subjects** | `POST`, `PUT`, `DELETE` | `/api/semester-subjects[/:id]` | `Admin` | Admin-only writes |
| | `GET` | `/api/semester-subjects` | `Admin`, `Teacher`, `Student` | Teacher: assigned offerings only; Student: enrolled semester offerings only (peer counts & teacher email omitted) |
| | `GET` | `/api/semester-subjects/:id` | `Admin`, `Teacher`, `Student` | Teacher: 403 if unassigned; Student: 403 if not enrolled in offering's semester (omits peer roster & dependency counts) |
| **Enrollments** | `POST`, `PUT`, `DELETE` | `/api/enrollments[/:id]` | `Admin` | Admin-only writes |
| | `GET` | `/api/enrollments` | `Admin`, `Teacher`, `Student` | Teacher: students in assigned offerings; Student: strictly self (`enr.student_id = req.user.student_id`) |
| | `GET` | `/api/enrollments/student/:id` | `Admin`, `Teacher`, `Student` | `checkStudentAccess`: Student can only view self |
| **Student Portal** | `GET` | `/api/student/*` | `Student` | Strictly self-scoped (`overview`, `courses`, `marks`, `attendance`, `analytics`, `profile`) via `req.user.student_id` |

### 3.4 Assessment Management Endpoints (`/api/assessments`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `POST` | `/api/assessments` | `Admin`, `Teacher` | If Teacher, `checkTeacherOfferingAccess` validates `semester_subject_id` is assigned to `req.user.teacher_id` |
| `GET` | `/api/assessments` | `Admin`, `Teacher`, `Student` | If Teacher, filters to assigned offerings; if Student, filters to enrolled offerings |
| `GET` | `/api/assessments/:id` | `Admin`, `Teacher`, `Student` | If Teacher, validates assessment belongs to assigned offering; if Student, validates enrollment |
| `GET` | `/api/assessments/semester-subject/:id` | `Admin`, `Teacher`, `Student` | If Teacher, validates offering assignment; if Student, validates enrollment |
| `PUT` | `/api/assessments/:id` | `Admin`, `Teacher` | If Teacher, `checkTeacherAssessmentAccess` ensures offering is assigned to teacher |
| `DELETE` | `/api/assessments/:id` | `Admin`, `Teacher` | If Teacher, `checkTeacherAssessmentAccess` ensures offering is assigned; blocked if marks exist |

### 3.5 Marks Management Endpoints (`/api/marks`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `POST` | `/api/marks` | `Admin`, `Teacher` | If Teacher, `checkTeacherMarksEntryAccess` verifies: offering assigned to teacher, student enrolled in that exact semester |
| `GET` | `/api/marks` | `Admin`, `Teacher`, `Student` | If Teacher, restricted to assigned offerings; if Student, restricted to self |
| `GET` | `/api/marks/:id` | `Admin`, `Teacher`, `Student` | If Teacher, `checkTeacherMarkItemAccess`; if Student, verifies `mark.student_id == req.user.student_id` |
| `GET` | `/api/marks/student/:student_id` | `Admin`, `Teacher`, `Student` | `checkStudentAccess`: Student can only view self; Teacher sees marks only for assigned offerings |
| `GET` | `/api/marks/assessment/:assessment_id` | `Admin`, `Teacher` | If Teacher, validates assessment belongs to assigned offering |
| `PUT` | `/api/marks/:id` | `Admin`, `Teacher` | If Teacher, `checkTeacherMarkItemAccess` verifies offering assignment |
| `DELETE` | `/api/marks/:id` | `Admin` | Admin-only operation |

### 3.6 Attendance Session Endpoints (`/api/attendance/sessions` & `/api/attendance-sessions`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `POST` | `/` | `Admin`, `Teacher` | If Teacher, `checkTeacherOfferingAccess` verifies offering assigned to teacher |
| `GET` | `/` | `Admin`, `Teacher`, `Student` | If Teacher, filters to assigned offerings; if Student, filters to enrolled offerings |
| `GET` | `/:id` | `Admin`, `Teacher`, `Student` | If Teacher, `checkTeacherSessionAccess` verifies offering assignment |
| `GET` | `/semester-subject/:id` | `Admin`, `Teacher`, `Student` | If Teacher, validates offering assignment; if Student, validates enrollment |
| `PUT` | `/:id` | `Admin`, `Teacher` | If Teacher, `checkTeacherSessionAccess` verifies offering assignment |
| `DELETE` | `/:id` | `Admin` | Admin-only operation; blocked if attendance records exist |

### 3.7 Attendance Record Endpoints (`/api/attendance/records` & `/api/attendance-records`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `POST` | `/` | `Admin`, `Teacher` | If Teacher, `checkTeacherAttendanceRecordAccess` verifies offering assignment & student enrollment semester |
| `GET` | `/` | `Admin`, `Teacher`, `Student` | If Teacher, filtered to assigned offerings; if Student, filtered to self |
| `GET` | `/:id` | `Admin`, `Teacher`, `Student` | If Teacher, validates offering assignment; if Student, validates self-ownership |
| `GET` | `/student/:student_id` | `Admin`, `Teacher`, `Student` | `checkStudentAccess`: Student can only view self; Teacher sees records only for assigned offerings |
| `GET` | `/session/:session_id` | `Admin`, `Teacher` | If Teacher, `checkTeacherSessionAccess` verifies session belongs to assigned offering |
| `PUT` | `/:id` | `Admin`, `Teacher` | If Teacher, `checkTeacherAttendanceItemAccess` verifies offering assignment |
| `DELETE` | `/:id` | `Admin` | Admin-only operation |

### 3.8 Performance Analytics Endpoints (`/api/performance`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `GET` | `/student/:student_id/overall` | `Admin`, `Student` | `checkStudentAccess`: Student can only view own performance (`req.user.student_id == student_id`) |
| `GET` | `/student/:student_id/semester/:semester_id` | `Admin`, `Teacher`, `Student` | Student can only view self; Teacher can view only if teacher teaches an offering in that semester for that student |
| `GET` | `/semester-subject/:semester_subject_id` | `Admin`, `Teacher` | If Teacher, `checkTeacherOfferingAccess` verifies offering is assigned to teacher |

### 3.9 Attendance Analytics Endpoints (`/api/attendance/analytics`)

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `GET` | `/low-attendance` | `Admin`, `Teacher` | If Teacher, filters defaulters to assigned offerings |
| `GET` | `/student/:student_id/overall` | `Admin`, `Student` | `checkStudentAccess`: Student can only view own overall attendance |
| `GET` | `/student/:student_id/semester/:semester_id` | `Admin`, `Teacher`, `Student` | Student can only view self; Teacher can view only if teacher teaches an offering in that semester for that student |
| `GET` | `/semester-subject/:semester_subject_id` | `Admin`, `Teacher` | If Teacher, `checkTeacherOfferingAccess` verifies offering is assigned to teacher |

### 3.10 Admin User Accounts & Role Assignment Endpoints (`/api/users`)

All `/api/users` endpoints require `authenticate` and `authorize('Admin')`, wrap writes in MySQL transactions, use `bcryptjs` (`12` salt rounds), and never select or expose `password_hash` or `token_version`.

| Method | Endpoint | Allowed Roles | Governance & Integrity Rules |
|---|---|---|---|
| `GET` | `/api/users` | `Admin` | Paginated directory with safe joined profile linkage and KPI stats |
| `GET` | `/api/users/linkable-profiles` | `Admin` | Returns unlinked Student profiles (`students LEFT JOIN users`), teacher linkage notes |
| `GET` | `/api/users/:id` | `Admin` | Detailed safe account metadata + linked profile + `is_last_active_admin` flag |
| `POST` | `/api/users` | `Admin` | Creates `Admin`, `Teacher`, or `Student` account (`min 12 chars`), validates unique email (`409`), enforces strict role/profile compatibility (`400`/`409`) |
| `PUT` | `/api/users/:id` | `Admin` | Updates email, role, or Student linkage; blocks silent conversion of linked Student/Teacher profiles (`409`), blocks self-demotion (`400`) & last-active-Admin demotion (`409`); bumps `token_version` on role/link changes |
| `PATCH` | `/api/users/:id/status` | `Admin` | Enables/disables login access without deleting academic profiles; blocks self-deactivation (`400`) & last-active-Admin disablement (`409`); increments `token_version` when disabled |
| `POST` | `/api/users/:id/reset-password` | `Admin` | Direct Admin password reset (`min 12 chars`); hashes via `bcryptjs` and increments `token_version` to revoke all active JWT sessions *(Note: SMTP/email reset delivery is not configured)* |

### 3.11 Unified Reports & Analytics Endpoints (`/api/reports`)

All `/api/reports` endpoints require `authenticate`, strict query validation via `reportValidator.js`, and role/ownership resolution via `reportService.js` (`resolveReportScope`) using `req.user` only. See [REPORTS_ANALYTICS.md](file:///D:/student-performance-analyzer/docs/REPORTS_ANALYTICS.md) for full specification.

| Method | Endpoint | Allowed Roles | Record-Level Authorization |
|---|---|---|---|
| `GET` | `/api/reports/filters` | `Admin`, `Teacher`, `Student` | Scoped dropdown metadata (`students` omitted for Student role) |
| `GET` | `/api/reports/settings` | `Admin`, `Teacher`, `Student` | Read-only institutional threshold settings |
| `PUT` | `/api/reports/settings` | `Admin` | Admin-only update of `system_settings.attendance_threshold_percentage` |
| `GET` | `/api/reports/overview` | `Admin`, `Teacher`, `Student` | Teacher: `ss.teacher_id = req.user.teacher_id`; Student: `enr.student_id = req.user.student_id` |
| `GET` | `/api/reports/academic-performance` | `Admin`, `Teacher`, `Student` | Role-scoped marks; `403` on unassigned offerings/assessments (Teacher) or peer/unenrolled IDs (Student) |
| `GET` | `/api/reports/attendance` | `Admin`, `Teacher`, `Student` | Role-scoped attendance & low-attendance alerts; `403` on unauthorized student/offering/assessment filters |
| `GET` | `/api/reports/enrollment` | `Admin` | Admin-only enrollment & faculty assignment analytics (`403` for Teacher/Student) |
| `GET` | `/api/reports/export/pdf` | `Admin`, `Teacher`, `Student` | Same role & ownership checks as JSON reports (`report_type=enrollment` restricted to `Admin`) |
| `GET` | `/api/reports/export/excel` | `Admin`, `Teacher`, `Student` | Same role & ownership checks as JSON reports (`report_type=enrollment` restricted to `Admin`) |

---

## 4. Record-Level Authorization Rules & Implementation

All record-level authorization utilities are centralized in [backend/utils/rbacUtils.js](file:///D:/student-performance-analyzer/backend/utils/rbacUtils.js) using parameterized MySQL queries:

### 4.1 Student Access Verification (`checkStudentAccess`)
```javascript
// Validates:
// 1. Admin -> Always allowed.
// 2. Student -> Allowed IF AND ONLY IF req.user.student_id matches targetStudentId.
// 3. Teacher -> Allowed IF AND ONLY IF teacher teaches at least one offering in which the student is enrolled.
```

### 4.2 Teacher Offering Access Verification (`checkTeacherOfferingAccess`)
```javascript
// Validates:
// Checks `semester_subjects` where `semester_subject_id = ? AND teacher_id = ?`.
// Returns 403 if the offering is assigned to another teacher or unassigned.
```

### 4.3 Teacher Marks Entry Verification (`checkTeacherMarksEntryAccess`)
```javascript
// Validates:
// 1. Assessment belongs to a semester_subject offering assigned to this teacher.
// 2. Target student enrollment matches the exact semester of that offering.
// Prevents cross-teacher and cross-semester marks entry.
```

### 4.4 Teacher Attendance Record Access Verification (`checkTeacherAttendanceRecordAccess`)
```javascript
// Validates:
// 1. Session belongs to a semester_subject offering assigned to this teacher.
// 2. Target student enrollment matches the exact semester of that offering.
// Prevents cross-teacher and cross-semester attendance marking.
```

---

## 5. Security Responses & Status Codes

| HTTP Status | Condition | Example Response |
|---|---|---|
| `401 Unauthorized` | Missing token | `{"status": "error", "message": "Access denied: Missing Authorization Bearer token."}` |
| `401 Unauthorized` | Invalid/expired token | `{"status": "error", "message": "Invalid token: Signature verification failed."}` |
| `401 Unauthorized` | Inactive account | `{"status": "error", "message": "Authentication failed: Account has been deactivated."}` |
| `401 Unauthorized` | Revoked token (`token_version` mismatch) | `{"status": "error", "message": "Session invalidated: Token has been revoked. Please log in again."}` |
| `403 Forbidden` | Role mismatch | `{"status": "error", "message": "Forbidden: Requires one of [Admin] roles."}` |
| `403 Forbidden` | URL parameter tampering (Student viewing another student) | `{"status": "error", "message": "Forbidden: You can only view your own student record."}` |
| `403 Forbidden` | Teacher accessing unassigned offering | `{"status": "error", "message": "Forbidden: This subject offering is not assigned to you."}` |
| `403 Forbidden` | Teacher accessing unassigned assessment/session | `{"status": "error", "message": "Forbidden: This assessment belongs to an offering not assigned to you."}` |
| `404 Not Found` | Entity not found | `{"status": "error", "message": "Student with ID 999 not found."}` |
| `409 Conflict` | Deletion blocked by foreign key or existing records | `{"status": "error", "message": "Cannot delete assessment: Marks have already been recorded."}` |

---

## 6. Verification and Automated Test Coverage

The system is tested across 10 core API, RBAC, and Dashboard E2E suites (plus Admin module browser suites):
1. `npm run test:rbac-api` — 63 tests: Unauthenticated access rejection, Admin full privileges, Teacher offering isolation, and Student personal data isolation.
2. `npm run test:auth-api` — 20 tests: Login, `/api/auth/me`, token refresh, password changes, logout token revocation, and rate limiting.
3. `npm run test:auth-middleware` — 32 tests: Password hashing, token validation, user status validation, and `authorize()` role enforcement.
4. `npm run test:integrity` — 7 suites: Database triggers, marks ceiling, semester consistency, and cascade deletion protection.
5. `npm run test:api` — Student REST API regression suite.
6. `npm run test:academic-api` — Academic Years, Semesters, Subjects, Offerings, and Enrollments API regression suite.
7. `npm run test:marks-api` — 36 tests: Assessment, Marks, and Performance Analytics API regression suite.
8. `npm run test:attendance-api` — 49 tests: Attendance Sessions, Records, and Analytics API regression suite.
9. `npm run test:admin-user-accounts` — Admin User Accounts & Role Assignment browser + API E2E suite.
10. `npm run test:teacher-dashboard` — Phase 7.3 Teacher Dashboard browser + API E2E suite (10 assertions covering Overview, Assigned Courses, Student Roster, Assessments, Transactional Bulk Marks, Attendance Roll Call, Analytics, RBAC Isolation, and Responsive Viewports).
11. `npm run test:student-dashboard` — Phase 7.4 Student Dashboard browser + API E2E suite (11 assertions covering Overview, My Courses, Pending vs 0.00 Marks, Excused-Safe Attendance, Analytics, Profile/Password Rotation, Anti-IDOR / 403 / 401 Isolation, and Responsive Viewports).
12. `npm run test:reports` — Phase 7.5 Unified Reports & Analytics E2E suite (8 suites / 21 checks covering Admin/Teacher/Student reports, configurable attendance threshold, RBAC & IDOR isolation, SQLi/filter validation, PDF/Excel binary exports, and Chrome DevTools responsive QA).
