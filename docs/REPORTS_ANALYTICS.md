# Unified Reports & Analytics Module (Phase 7.5)

**Project:** Student Academic Performance Analyzer  
**Module:** Phase 7.5 — Unified Reports & Analytics  
**Mount Point:** `/api/reports`  
**Database Migration:** `03_system_settings` (`system_settings` table)

---

## 1. Architecture Overview

The Unified Reports & Analytics module provides database-driven reporting, cross-filtered analytics, and real downloadable PDF and Excel exports across all three portal roles (`Admin`, `Teacher`, and `Student`) using a single RBAC-isolated backend pipeline and a shared role-aware frontend workspace.

### Backend Components
- **Migration (`database/migrations/03_system_settings.sql`, executed via `database/migrate.js`)**: Creates `system_settings` and seeds `attendance_threshold_percentage = 75.00` (configurable project default).
- **Router (`backend/routes/reportRoutes.js`)**: Mounted at `/api/reports` in `backend/server.js`; enforces `authenticate`, `authorize(...)`, and request validation middleware on every endpoint.
- **Validator (`backend/middleware/reportValidator.js`)**: Strictly validates filter IDs, status enums, ISO calendar date ranges (`YYYY-MM-DD`, `date_from <= date_to`), `threshold` (`0..100`), `search` length (`<= 100`), pagination (`page >= 1`, `1 <= limit <= 100`), `report_type`, and Admin threshold update payloads.
- **SQL Aggregation & Scope Service (`backend/utils/reportService.js`)**: Resolves role ownership from `req.user`, enforces SQL-level record isolation, executes parameterized MySQL aggregations without duplicate-counting joins, and formats payloads.
- **Controller (`backend/controllers/reportController.js`)**: Exposes JSON report endpoints, configurable threshold management, and streaming PDF/Excel export downloads.
- **Export Generators (`backend/utils/reportExportUtils.js`)**: Generates binary PDF (`pdfkit`) and multi-sheet XLSX (`exceljs`) documents directly from verified, role-scoped SQL report payloads.

### Frontend Components
- **Shared Workspace (`frontend/js/reports.js`)**: Role-aware UI rendered into `#reports-workspace-mount` inside:
  - Admin Console (`frontend/pages/admin.html` `#view-reports`, wired in `frontend/js/dashboard.js`)
  - Teacher Portal (`frontend/pages/teacher.html` `#view-tch-reports`, wired in `frontend/js/teacher.js`)
  - Student Portal (`frontend/pages/student.html` `#view-stu-reports`, wired in `frontend/js/student.js`)
- **UI Capabilities**: Role-scoped tabs (`Reports Overview`, `Academic Performance`, `Attendance Analysis`, and Admin-only `Enrollment Reports`), cascading filters, active filter chips, configurable attendance threshold editor (Admin) or read-only indicator (Teacher/Student), Detailed Report Viewer modal (`#modal-rep-detail`), pagination controls, empty/loading/error states, and authenticated PDF/Excel downloads.

---

## 2. Role-Based Access & Data Isolation

All identity and ownership checks derive exclusively from the verified JWT payload (`req.user`) and live MySQL lookups—frontend-supplied `role`, `teacher_id`, or `student_id` claims are never trusted.

| Role | Scope | Permitted Tabs / Endpoints | Blocked Actions (`403 Forbidden`) |
|---|---|---|---|
| **Admin** | Institution-wide across all years, semesters, offerings, teachers, and students | `filters`, `settings` (GET & PUT), `overview`, `academic-performance`, `attendance`, `enrollment`, `export/pdf`, `export/excel` | — |
| **Teacher** | Strictly assigned offerings (`ss.teacher_id = req.user.teacher_id`) and students enrolled in those offerings | `filters`, `settings` (GET), `overview`, `academic-performance`, `attendance`, `export/pdf` & `export/excel` (non-enrollment) | `GET /enrollment`, `PUT /settings`, `export/*?report_type=enrollment`, unassigned `semester_subject_id`, unassigned `assessment_id`, unrelated `student_id` |
| **Student** | Strictly self (`enr.student_id = req.user.student_id`) | `filters`, `settings` (GET), `overview`, `academic-performance`, `attendance`, `export/pdf` & `export/excel` (non-enrollment) | `GET /enrollment`, `PUT /settings`, `export/*?report_type=enrollment`, peer `student_id` (anti-IDOR), unenrolled `semester_subject_id` or `assessment_id` |

Unauthenticated, invalid, revoked (`token_version` mismatch), or expired JWT requests return `401 Unauthorized`.

---

## 3. REST API Endpoints

### 3.1 Filter Metadata & Threshold Settings
- **`GET /api/reports/filters`** (`Admin`, `Teacher`, `Student`)  
  Returns role-scoped dropdown lists (`academic_years`, `semesters`, `subjects`, `offerings`, `assessments`, plus `students` for Admin/Teacher only) and the active `threshold_percentage` / `stored_threshold_percentage`.
- **`GET /api/reports/settings`** (`Admin`, `Teacher`, `Student`)  
  Returns `attendance_threshold_percentage`, `default_threshold_percentage` (`75.00`), `updated_at`, and `policy_note`.
- **`PUT /api/reports/settings`** (`Admin` only)  
  Updates `system_settings.attendance_threshold_percentage` (`0`–`100`) and records `updated_by = req.user.user_id`.

### 3.2 Report Data Endpoints
- **`GET /api/reports/overview`** (`Admin`, `Teacher`, `Student`)  
  Returns role-specific entity KPIs, overall evaluated marks %, overall attendance %, `semester_comparison`, and `subject_comparison`.
- **`GET /api/reports/academic-performance`** (`Admin`, `Teacher`, `Student`)  
  Returns overall `summary`, `subject_summary`, `assessment_summary`, `student_summary` (Admin & Teacher), and paginated `detailed_records` with `pagination`.
- **`GET /api/reports/attendance`** (`Admin`, `Teacher`, `Student`)  
  Returns overall `summary`, `subject_summary`, `student_summary`, `low_attendance_students`, and paginated `session_history` with `pagination`.
- **`GET /api/reports/enrollment`** (`Admin` only)  
  Returns master `summary`, `student_status_breakdown`, `enrollment_status_breakdown`, `semester_enrollments`, `offering_enrollments`, `teacher_assignments`, and paginated `detailed_enrollments`.

### 3.3 Export Endpoints
- **`GET /api/reports/export/pdf`** (`Admin`, `Teacher`, `Student`; `report_type=enrollment` restricted to `Admin`)  
  Streams a formatted landscape A4 `application/pdf` document (`spa_<reportType>_<role>_<YYYY-MM-DD>.pdf`).
- **`GET /api/reports/export/excel`** (`Admin`, `Teacher`, `Student`; `report_type=enrollment` restricted to `Admin`)  
  Streams a multi-worksheet `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` workbook (`spa_<reportType>_<role>_<YYYY-MM-DD>.xlsx`).

Both export endpoints enforce `EXPORT_ROW_LIMIT = 5000` on detailed rows and emit `X-Export-Truncated`, `X-Export-Limit`, and `X-Export-Total-Rows` headers (plus embedded notices in PDF/Excel and a warning toast in `frontend/js/reports.js`) if the result set exceeds 5,000 rows.

---

## 4. Supported Query Filters

Validated in `backend/middleware/reportValidator.js` before any SQL runs:

| Parameter | Type / Format | Description |
|---|---|---|
| `academic_year_id` | Positive integer or `'all'` | Filters by academic year |
| `semester_id` | Positive integer or `'all'` | Filters by semester |
| `subject_id` | Positive integer or `'all'` | Filters by catalog subject |
| `semester_subject_id` | Positive integer or `'all'` | Filters by specific course offering (RBAC-checked) |
| `assessment_id` | Positive integer or `'all'` | Filters by specific assessment (RBAC-checked) |
| `student_id` | Positive integer or `'all'` | Filters by student (RBAC-checked; blocked on peer IDs for Students and unrelated students for Teachers) |
| `evaluation_status` | `'graded'`, `'pending'`, `'all'` | Filters graded vs pending marks in Academic Performance |
| `attendance_status` | `'Present'`, `'Late'`, `'Absent'`, `'Excused'`, `'Unmarked'`, `'all'` | Filters attendance records |
| `enrollment_status` | `'Enrolled'`, `'Completed'`, `'Dropped'`, `'all'` | Filters enrollment status |
| `student_status` | `'Active'`, `'Inactive'`, `'Graduated'`, `'Suspended'`, `'all'` | Filters master student status |
| `date_from`, `date_to` | `YYYY-MM-DD` (`date_from <= date_to`) | Filters `assessment_date`, `session_date`, or `enrollment_date` |
| `threshold` | Number `0`–`100` (max 2 decimals) | Optional per-request attendance threshold override |
| `search` | String (`<= 100` chars) | Parameterized `LIKE` search across subject, term, year, student, and assessment fields |
| `page`, `limit` | `page >= 1`, `1 <= limit <= 100` | Pagination controls (default `limit = 25`; frontend uses `15`; exports use `EXPORT_ROW_LIMIT = 5000`) |
| `report_type` | `'overview'`, `'academic-performance'`, `'attendance'`, `'enrollment'` | Required target type for `/export/pdf` and `/export/excel` |

---

## 5. Calculation Methodology

### Academic Performance
- **Marks Percentage:** `(SUM(marks_obtained) / SUM(evaluated max_marks)) * 100` computed strictly over graded assessments (`m.mark_id IS NOT NULL`).
- **Pending vs Zero Marks:** Verified `0.00` marks are included as graded records; ungraded assessments (`m.mark_id IS NULL`) are counted under `assessments_pending`, excluded from denominators, and never treated as `0`.
- **Empty Datasets:** When zero graded marks exist, `overall_percentage`, `highest_percentage`, and `lowest_percentage` return `null` (rendered as `"Not Evaluated"`).
- **Grades & Weightages:** `assessments.weightage_percentage` is surfaced directly from the database. Letter grades (`marks.grade`) are shown only when explicitly recorded; no official VIT grade thresholds are invented.

### Attendance & Threshold Policy
- **Attended Sessions:** `Present + Late`
- **Evaluated Sessions:** `Present + Late + Absent` (`Excused` sessions are excluded from the denominator).
- **Attendance Percentage:** `(Attended / Evaluated) * 100` when `Evaluated > 0`; otherwise `null` with status `"Not Evaluated"`.
- **Threshold Policy:** Low-attendance flags (`Evaluated > 0` and `attendance_percentage < threshold`) use `system_settings.attendance_threshold_percentage` (default `75.00%`). This default is a **configurable project setting**, not an official VIT policy.

---

## 6. Export Formatting

- **PDF Exports (`pdfkit`)**: Landscape A4 document with branded dark header banner, generation timestamp (UTC), role scope, applied filters summary, KPI summary cards, calculation/threshold methodology notes, alternating-row tables, and buffered `Page X of Y` footers.
- **Excel Exports (`exceljs`)**: Multi-sheet `.xlsx` workbook with frozen header rows, auto-sized columns, real Excel numeric/date formats (`0`, `0.00`, `yyyy-mm-dd`), and dedicated sheets per report type:
  - `overview`: `Summary`, `Semester Comparison`, `Subject Comparison`
  - `academic-performance`: `Summary`, `Subject Marks Summary`, `Assessment Analysis`, `Student Marks Summary` (Admin/Teacher), `Detailed Marks`
  - `attendance`: `Summary`, `Subject Attendance`, `Low Attendance List`, `Session Attendance History`
  - `enrollment`: `Summary`, `Semester Enrollments`, `Course Offerings`, `Teacher Assignments`, `Detailed Enrollments`

---

## 7. Verification & Automated QA

Run the Phase 7.5 automated API, export, and headless Chrome DevTools QA suite via:

```bash
npm run test:reports
```

Implemented in `backend/scripts/test_reports.js`, covering:
1. Empty dataset `null` / `"Not Evaluated"` handling.
2. Admin Overview, Academic Performance, Attendance, Enrollment, and pagination.
3. Configurable attendance threshold (`PUT /api/reports/settings`) and `?threshold=` query override.
4. Teacher offering/student/enrollment/settings `403` isolation.
5. Student personal calculation accuracy, pending vs `0.00` marks, `Excused`-only `"Not Evaluated"`, and peer/unenrolled `403` IDOR protection.
6. Invalid filter `400` validation, SQL injection resistance, combined multi-filters, and `401` missing/expired/invalid JWT guards.
7. Real PDF (`%PDF-`) and multi-sheet XLSX binary parsing + `403` export guards.
8. Headless Chrome UI, Detail Modal, download triggers, empty states, `1366px` / `768px` / `390px` responsive overflow checks, and zero console errors across Admin, Teacher, and Student portals.
