# Student Dashboard Module (Phase 7.4)

The Student Dashboard provides authenticated `Student` users with a strictly isolated personal academic portal at `/student` (`frontend/pages/student.html`, `frontend/js/student.js`) backed by self-scoped REST endpoints under `/api/student`.

## Dashboard Views

1. **Overview (`#view-stu-overview`)**: Displays real database KPIs (`Enrolled Subjects`, `Current Semester`, `Assessments Completed`, `Overall Attendance`), an honest `#student-empty-state` when no semester enrollments exist, Cumulative Marks Average, Attendance Standing badge, Recent Marks & Results, and Subject-Wise Academic Summary.
2. **My Courses (`#view-stu-courses`)**: Lists only offerings in semesters where the authenticated student is enrolled, with search, semester filtering, and a Course Details modal (`#modal-stu-course-details`) linking directly to course-filtered Marks and Attendance views.
3. **My Marks & Results (`#view-stu-marks`)**: Displays subject-wise performance summaries and assessment-wise marks, clearly separating `Graded` scores (including verified `0.00` marks) from `Pending` (`Not Graded`) assessments excluded from cumulative percentages. Letter grades are displayed only when stored in the database.
4. **My Attendance (`#view-stu-attendance`)**: Displays read-only subject-wise attendance summaries and chronological session logs following the formula `Attended = Present + Late` and `Evaluated = Present + Late + Absent` (Excused leaves excluded from denominator; shows `"Not Evaluated"` when evaluated sessions equal zero).
5. **Performance Analytics (`#view-stu-analytics`)**: Renders real-data CSS progress bar comparisons for Subject-Wise Marks, Subject-Wise Attendance (75% threshold coloring), chronological Assessment Performance Trends, and a Semester Academic Summary table.
6. **My Academic Reports (`#view-stu-reports`, `frontend/js/reports.js`)**: Self-scoped Reports & Analytics workspace (`Reports Overview`, `Academic Performance`, `Attendance Analysis`) with cascading filters, Detailed Record Viewer modal, and downloadable PDF/Excel exports.
7. **Profile / Account (`#view-stu-profile`)**: Displays read-only academic profile and linked safe account fields (`email`, `role`, `account_status`, `last_login`) with a self-service Change Password form wired to `POST /api/auth/change-password`.

## Self-Scoped Student APIs (`/api/student/*`)

Mounted via `backend/routes/studentPortalRoutes.js` (`authenticate` + `authorize('Student')`) and implemented in `backend/controllers/studentPortalController.js`:

- `GET /api/student/overview` — KPIs, current semester, recent graded marks, and subject summary.
- `GET /api/student/courses` — Enrolled semesters and subject offerings (with optional `semester_id`, `academic_year_id`, `search` filters).
- `GET /api/student/marks` — Subject summaries and assessment results (`Graded` vs `Pending`).
- `GET /api/student/attendance` — Overall & subject-wise attendance summaries plus read-only session logs.
- `GET /api/student/analytics` — Subject marks comparison, chronological assessment trends, attendance comparison, and semester rollups.
- `GET /api/student/profile` — Safe profile and account summary (never returns `password_hash` or `token_version`).

## Student Data Isolation & Verification

- Every `/api/student/*` query binds exclusively to `req.user.student_id` and `req.user.user_id`; any `student_id` supplied in query parameters or request bodies is ignored, and no `:student_id` URL parameter exists.
- Hardened `GET /api/semester-subjects` and `GET /api/semester-subjects/:id` in `backend/controllers/semesterSubjectController.js` to enforce Student enrollment scoping (`403 Forbidden` on unenrolled offerings) and omit peer `enrollment_count`, `dependency_counts`, and `teacher_email`.
- Role-init guards across Admin and Teacher frontend modules prevent spurious 403 background calls when `Auth.requireAuth` redirects Students away from `/admin` or `/teacher`.
- Automated Chrome DevTools + API verification: `npm run test:student-dashboard` (`backend/scripts/test_student_dashboard.js`).
