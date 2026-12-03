# Student Academic Performance Analyzer

An enterprise-grade, database-driven academic performance, attendance, enrollment, and reporting platform built on **Node.js**, **Express.js**, **MySQL 8.0** (with ACID foreign keys & integrity triggers), **MongoDB Atlas** (optional audit logging), and a role-isolated **HTML / CSS / Vanilla JavaScript** SaaS frontend.

---

## Key Features

- **Role-Based Portals & Strict RBAC**:
  - **Admin Console (`/admin`)**: Academic Years, Semesters, Subjects, Course Offerings, Faculty Directory, Student Directory, Semester Enrollments (individual & transactional bulk), User Accounts & Role Assignment, Institution Reports & Analytics, and live System Health checks.
  - **Teacher Portal (`/teacher`)**: Assigned Courses, Student Roster, Assessment CRUD, Individual & Transactional Bulk Marks Entry, Attendance Sessions & Roll Call, Class Performance & Attendance Analytics, Teaching Reports, and Profile / Password Change.
  - **Student Portal (`/student`)**: Personal Academic Overview, Enrolled Courses, Marks & Results (`Graded` vs `Pending` separation, explicit `0.00` scores), Read-Only Attendance Register (`Excused`-excluded denominator), Performance Analytics, My Academic Reports, and Profile / Password Change.
- **Unified Reports & Analytics (`/api/reports`)**:
  - Cross-filtered Overview, Academic Performance, Attendance Analysis (with configurable `system_settings` threshold, default `75.00%`), and Admin Enrollment Reports.
  - Real downloadable **PDF** (`pdfkit`) and multi-worksheet **Excel** (`exceljs`) exports with applied filters, generation timestamps, `5,000`-row export limit safeguards + truncation notices, and server-side RBAC enforcement.
- **Database Integrity & Security**:
  - 14 MySQL 8.0 InnoDB tables, 15 foreign keys (`RESTRICT` / `SET NULL`), and 8 `BEFORE INSERT` / `BEFORE UPDATE` triggers preventing marks ceiling violations and cross-semester inconsistencies.
  - JWT Bearer authentication (`HS256`), `bcryptjs` (`12` salt rounds), `token_version` revocation on logout/password reset/deactivation, login rate limiting, parameterized SQL, strict input validation, XSS-escaped DOM rendering, and hardened HTTP security headers.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Backend | Node.js, Express.js (`^5.3.0`), `express-validator`, `cors` |
| Primary Database | MySQL 8.0 (`mysql2` connection pool, InnoDB triggers & FKs) |
| Secondary Database | MongoDB Atlas (`mongoose`, non-blocking `audit_logs` & health checks) |
| Auth & Security | `jsonwebtoken` (`HS256`), `bcryptjs` (`12` rounds), custom sliding-window login rate limiter |
| Reporting & Exports | `pdfkit` (`^0.21.0`), `exceljs` (`^4.4.0`) |
| Frontend | Semantic HTML5, CSS3 design tokens, Vanilla JavaScript (zero framework bloat) |

---

## Windows Setup & Run Instructions

### Prerequisites
1. **Node.js** (v18+ / v20+ recommended; tested on Node.js v26.13.1)
2. **MySQL Server 8.0+** running locally (e.g. `127.0.0.1:3306`)
3. **Google Chrome** (only required if running headless Chrome browser QA suites)
4. *(Optional)* **MongoDB Atlas** cluster URI for `audit_logs` persistence

### 1. Install Dependencies
```powershell
cd D:\student-performance-analyzer
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your own values (never commit `.env`):
```powershell
copy .env.example .env
```
Required variables in `.env`:
- `PORT=5000`
- `NODE_ENV=development`
- `DB_HOST=127.0.0.1`
- `DB_PORT=3306`
- `DB_USER=root`
- `DB_PASSWORD=<your-mysql-password>`
- `DB_NAME=student_performance_db`
- `JWT_SECRET=<random-secret-at-least-32-characters>`
- `JWT_EXPIRES_IN=24h`
- `ADMIN_EMAIL=<initial-admin-email>`
- `ADMIN_PASSWORD=<initial-admin-password-min-12-chars>`
- `MONGODB_URI=<optional-mongodb-atlas-srv-uri>`
- `CORS_ORIGIN=<optional-comma-separated-allowed-origins>`

Create the MySQL database if it does not already exist:
```sql
CREATE DATABASE IF NOT EXISTS student_performance_db
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

### 3. Run Database Migrations & Seed Accounts
```powershell
# Apply baseline schema (01_initial_schema), Auth/RBAC (02_auth_rbac), and System Settings (03_system_settings)
npm run migrate

# Seed initial Admin account from ADMIN_EMAIL / ADMIN_PASSWORD in .env (idempotent)
npm run seed:admin

# Optional (development only): seed demo Teacher & Student profiles
node backend/scripts/init_demo_users.js
```

### 4. Start the Server
```powershell
# Production / standard start
npm start

# Development auto-reload (nodemon)
npm run dev
```
Open **`http://localhost:5000/login`** in your browser.

---

## Automated Testing

Start the backend server (`npm start`) in one terminal when running API/dashboard regression suites individually, or run `npm run test:integrity`, `npm run test:auth-middleware`, and `npm run test:reports` standalone:

| Script | Scope |
|---|---|
| `npm run test:integrity` | 7 MySQL trigger & referential integrity suites (transactional rollback) |
| `npm run test:auth-middleware` | JWT verification, expiry, `token_version` revocation, `authorize()` |
| `npm run test:auth-api` | Login, `/me`, logout, password change, rate limiting (`429`) |
| `npm run test:rbac-api` | Admin/Teacher/Student endpoint & record-level isolation (`401`/`403`) |
| `npm run test:api` | Student CRUD & profile linkage APIs |
| `npm run test:academic-api` | Academic Years, Semesters, Subjects, Offerings, Enrollments APIs |
| `npm run test:marks-api` | Assessments, Marks ceiling triggers & Performance Analytics APIs |
| `npm run test:attendance-api` | Attendance Sessions, Records, Excused-exclusion & Low-Attendance APIs |
| `npm run test:admin-academic-years` | Admin Academic Years E2E browser + responsive QA |
| `npm run test:admin-semesters` | Admin Semesters E2E browser + responsive QA |
| `npm run test:admin-subjects` | Admin Subjects E2E browser + responsive QA |
| `npm run test:admin-teachers` | Admin Teachers E2E browser + responsive QA |
| `npm run test:admin-students` | Admin Students E2E browser + responsive QA |
| `npm run test:admin-offerings-enrollments` | Admin Course Offerings & Bulk Enrollments E2E browser + responsive QA |
| `npm run test:admin-user-accounts` | Admin User Accounts, Role Assignment & Session Revocation E2E QA |
| `npm run test:teacher-dashboard` | Teacher Portal E2E browser, API, RBAC & responsive QA |
| `npm run test:student-dashboard` | Student Portal E2E browser, IDOR/RBAC & responsive QA |
| `npm run test:reports` | Unified Reports & Analytics, PDF/Excel exports & responsive QA |

---

## Documentation Index

- [Database Design](file:///D:/student-performance-analyzer/database/DATABASE_DESIGN.md)
- [RBAC & Security Specification](file:///D:/student-performance-analyzer/docs/RBAC.md)
- [Academic API](file:///D:/student-performance-analyzer/docs/ACADEMIC_API.md)
- [Student API](file:///D:/student-performance-analyzer/docs/STUDENT_API.md)
- [Assessment & Marks API](file:///D:/student-performance-analyzer/docs/ASSESSMENT_MARKS_API.md)
- [Attendance API](file:///D:/student-performance-analyzer/docs/ATTENDANCE_API.md)
- [Admin Dashboard Guide](file:///D:/student-performance-analyzer/docs/ADMIN_DASHBOARD.md)
- [Teacher Dashboard Guide](file:///D:/student-performance-analyzer/docs/TEACHER_DASHBOARD.md)
- [Student Dashboard Guide](file:///D:/student-performance-analyzer/docs/STUDENT_DASHBOARD.md)
- [Unified Reports & Analytics](file:///D:/student-performance-analyzer/docs/REPORTS_ANALYTICS.md)
- [Final Integration & QA Report](file:///D:/student-performance-analyzer/docs/FINAL_QA_REPORT.md)
