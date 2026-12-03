# Teacher Dashboard Module (Phase 7.3)

The Teacher Dashboard provides authenticated `Teacher` users with a scoped faculty workspace at `/teacher` (`frontend/pages/teacher.html`, `frontend/js/teacher.js`) backed by real MySQL APIs and strict offering-level RBAC enforcement.

## Architecture & Views

1. **Overview (`#view-tch-overview`)**: Live KPI cards (Assigned Subjects, Enrolled Students, Total Assessments, Attendance Sessions), real `#teacher-empty-state` when no offerings are assigned, Recent Assessments list, Quick Actions, and Assigned Subjects summary table.
2. **My Courses (`#view-tch-courses`)**: Search and Academic Year / Semester filter over only the authenticated teacher's offerings (`GET /api/semester-subjects`), Course Details modal (`#modal-tch-course-details`), and direct jump links to Assessments, Marks, and Attendance.
3. **Student Roster (`#view-tch-roster`)**: Offering selector (`GET /api/enrollments?semester_id=...`), student search, and a Student Academic Summary modal (`#modal-tch-student-summary`) combining `GET /api/performance/student/:student_id/semester/:semester_id` and `GET /api/attendance/analytics/student/:student_id/semester/:semester_id`.
4. **Assessments (`#view-tch-assessments`)**: Create, edit, and safely delete assessments (`POST/PUT/DELETE /api/assessments`) for assigned offerings with inline client + server duplicate/409/400 error feedback.
5. **Marks Entry & Gradebook (`#view-tch-marks`)**: Assessment selector, live percentage preview, `max_marks` client/server guards, single-row save (`POST/PUT /api/marks`), and transactional bulk gradebook save (`POST /api/marks/bulk`).
6. **Attendance Sessions & Roll Call (`#view-tch-attendance`)**: Session creation (`POST /api/attendance/sessions`) with duplicate 409 guard, safe deletion (`DELETE /api/attendance/sessions/:id`), quick-mark buttons (`Present`, `Late`, `Absent`, `Excused`), and transactional bulk roll call (`POST /api/attendance/records/bulk`).
7. **Performance & Attendance Analytics (`#view-tch-analytics`)**: Real DB-computed class summary, CSS-rendered assessment average comparison bars, student-wise marks breakdown (`GET /api/performance/semester-subject/:id`), attendance breakdown honoring the Excused-exclusion / `"Not Evaluated"` rule (`GET /api/attendance/analytics/semester-subject/:id`), and adjustable-threshold defaulter alerts (`GET /api/attendance/analytics/low-attendance`).
8. **Teaching Reports (`#view-tch-reports`, `frontend/js/reports.js`)**: Scoped Reports & Analytics workspace (`Reports Overview`, `Academic Performance`, `Attendance Analysis`) strictly limited to the teacher's assigned offerings, with Detailed Record Viewer modal and downloadable PDF/Excel exports.
9. **Profile / Account (`#view-tch-profile`)**: Authenticated teacher account details and self-service password change (`POST /api/auth/change-password`).

## RBAC & Verification

- Client route guards in `frontend/js/dashboard.js`, `frontend/js/teachers.js`, and `frontend/js/user_accounts.js` prevent non-Admin users from triggering Admin API errors during role redirects, while all backend controllers enforce `req.user.role === 'Teacher'` and `teacher_id` ownership checks (returning `403 Forbidden` on cross-teacher or unassigned access).
- Automated Chrome DevTools + API E2E verification script: `npm run test:teacher-dashboard` (`backend/scripts/test_teacher_dashboard.js`).
