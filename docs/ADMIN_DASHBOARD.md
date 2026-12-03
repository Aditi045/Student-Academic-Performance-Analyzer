# Admin Dashboard Module (Phase 7.2 + Phase 7.5)

The Admin Dashboard provides authenticated `Admin` users with complete institutional governance at `/admin` (`frontend/pages/admin.html`, `frontend/js/dashboard.js`) backed by MySQL REST APIs, transactional safeguards, and strict `Admin`-only RBAC enforcement.

## Architecture & Modules

1. **Overview (`#view-overview`)**: Real database KPI counters (`Total Students`, `Total Teachers`, `Total Subjects`, `Academic Years`), dynamic Active Term status indicator in the topbar, quick-launch cards to every governance module, and an interactive topbar `System Status` probe (`GET /api/db-health` + `GET /api/mongodb-health`).
2. **Academic Years (`#view-academic-years`, `frontend/js/academic_years.js`)**: CRUD management with date-order validation (`end_date > start_date`), duplicate rejection (`409`), active-term calendar detection, and FK deletion protection.
3. **Semesters (`#view-semesters`, `frontend/js/semesters.js`)**: Term creation under Academic Years, semester number validation (`1–12`), calendar containment checks, filtering, and FK delete guards.
4. **Subjects (`#view-subjects`, `frontend/js/subjects.js`)**: Master subject catalog with unique `subject_code`, credit limits, department filtering, and offering dependency checks.
5. **Course Offerings (`#view-offerings`, `frontend/js/offerings.js`)**: Assign catalog subjects to semesters (`POST/PUT/DELETE /api/semester-subjects`), allocate faculty (`teachers.teacher_id`), lock semester/subject edits when historical assessments/sessions exist, and block unsafe deletions (`409`).
6. **Teachers (`#view-teachers`, `frontend/js/teachers.js`)**: Faculty profile directory with optional linked `Teacher` auth account provisioning, profile details modal, and offering dependency guards.
7. **Students (`#view-students`, `frontend/js/students.js`)**: Student directory with roll-number normalization, optional auth account linking/provisioning, academic performance/attendance summary modal, and deletion protection when enrollments/marks/attendance exist.
8. **Enrollments (`#view-enrollments`, `frontend/js/enrollments.js`)**: Individual and transactional bulk student semester enrollment (`POST /api/enrollments/bulk`) with per-student partial-success reporting, `Active`-student checks, derived semester offerings view, and FK delete guards.
9. **User Accounts & Role Assignment (`#view-user-accounts`, `frontend/js/user_accounts.js`)**: Safe account directory (`password_hash` & `token_version` never returned), profile linkage management, account enable/disable (`PATCH /api/users/:id/status`), Admin password reset (`POST /api/users/:id/reset-password`), self-demotion/self-deactivation guards, and last-active-Admin lockout protection.
10. **Institution Reports (`#view-reports`, `frontend/js/reports.js`)**: Unified Reports & Analytics workspace covering all 4 report tabs (`Reports Overview`, `Academic Performance`, `Attendance Analysis`, `Enrollment Reports`), configurable `attendance_threshold_percentage` policy editor (`PUT /api/reports/settings`), Detail Modal, and PDF/Excel downloads.

## Automated Verification

Each Admin module has a dedicated Chrome DevTools + API E2E suite in `backend/scripts/`:
- `npm run test:admin-academic-years`
- `npm run test:admin-semesters`
- `npm run test:admin-subjects`
- `npm run test:admin-teachers`
- `npm run test:admin-students`
- `npm run test:admin-offerings-enrollments`
- `npm run test:admin-user-accounts`
- `npm run test:reports`
