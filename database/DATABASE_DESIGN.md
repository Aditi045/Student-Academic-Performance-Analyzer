# Student Academic Performance Analyzer - Database Design & Architecture

## 1. System Overview & Objective
The **Student Academic Performance Analyzer** is an enterprise-grade academic evaluation platform designed to track, analyze, and predict student academic progression over semesters. 

The primary relational storage is implemented on **MySQL 8.0 (InnoDB engine)**, ensuring full ACID compliance, strict referential integrity, strong data typing, and query optimization. The database design strictly follows relational database design principles and is fully normalized up to **Third Normal Form (3NF)**.

---

## 2. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    ACADEMIC_YEARS ||--o{ SEMESTERS : "contains (1:N)"
    SEMESTERS ||--o{ SEMESTER_SUBJECTS : "offers (1:N)"
    SUBJECTS ||--o{ SEMESTER_SUBJECTS : "included_in (1:N)"
    STUDENTS ||--o{ STUDENT_SEMESTERS : "enrolls (1:N)"
    SEMESTERS ||--o{ STUDENT_SEMESTERS : "has_enrollments (1:N)"
    SEMESTER_SUBJECTS ||--o{ ASSESSMENTS : "defines (1:N)"
    SEMESTER_SUBJECTS ||--o{ ATTENDANCE_SESSIONS : "conducts (1:N)"
    ASSESSMENTS ||--o{ MARKS : "graded_by (1:N)"
    STUDENT_SEMESTERS ||--o{ MARKS : "receives (1:N)"
    ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : "records (1:N)"
    STUDENT_SEMESTERS ||--o{ ATTENDANCE_RECORDS : "attended_by (1:N)"

    ACADEMIC_YEARS {
        int year_id PK
        varchar year_name UK
        date start_date
        date end_date
    }

    SEMESTERS {
        int semester_id PK
        int academic_year_id FK
        tinyint semester_number
        varchar term_name
        date start_date
        date end_date
    }

    STUDENTS {
        int student_id PK
        varchar roll_number UK
        varchar first_name
        varchar last_name
        varchar email UK
        varchar phone
        date date_of_birth
        enum gender
        date admission_date
        enum status
    }

    SUBJECTS {
        int subject_id PK
        varchar subject_code UK
        varchar subject_name
        decimal credits
        varchar department
    }

    SEMESTER_SUBJECTS {
        int semester_subject_id PK
        int semester_id FK
        int subject_id FK
        varchar faculty_name
    }

    STUDENT_SEMESTERS {
        int enrollment_id PK
        int student_id FK
        int semester_id FK
        date enrollment_date
        enum enrollment_status
    }

    ASSESSMENTS {
        int assessment_id PK
        int semester_subject_id FK
        varchar assessment_name
        enum assessment_type
        decimal max_marks
        decimal weightage_percentage
        date assessment_date
    }

    MARKS {
        int mark_id PK
        int assessment_id FK
        int enrollment_id FK
        decimal marks_obtained
        varchar grade
        varchar remarks
    }

    ATTENDANCE_SESSIONS {
        int session_id PK
        int semester_subject_id FK
        date session_date
        time session_time
        varchar topic_covered
        enum session_type
    }

    ATTENDANCE_RECORDS {
        int attendance_id PK
        int session_id FK
        int enrollment_id FK
        enum status
        varchar remarks
    }
```

---

## 3. Relational Schema Specification

### 3.1 `academic_years`
- **Purpose**: Defines distinct academic calendar cycles (e.g. `2024-2025`).
- **Primary Key**: `year_id` (INT, Auto Increment)
- **Attributes**:
  - `year_name` VARCHAR(20) NOT NULL UNIQUE
  - `start_date` DATE NOT NULL
  - `end_date` DATE NOT NULL
  - `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  - `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
- **Constraints**:
  - `chk_academic_year_dates`: `CHECK (end_date > start_date)`

### 3.2 `semesters`
- **Purpose**: Represents academic terms within an academic year (e.g. Fall, Spring, Semester 1–8).
- **Primary Key**: `semester_id` (INT, Auto Increment)
- **Foreign Key**: `academic_year_id` → `academic_years(year_id)` (`ON DELETE RESTRICT ON UPDATE CASCADE`)
- **Attributes**:
  - `semester_number` TINYINT UNSIGNED NOT NULL
  - `term_name` VARCHAR(50) NOT NULL
  - `start_date` DATE NOT NULL
  - `end_date` DATE NOT NULL
- **Constraints**:
  - `uq_academic_year_semester`: `UNIQUE (academic_year_id, semester_number)`
  - `chk_semester_number`: `CHECK (semester_number BETWEEN 1 AND 12)`
  - `chk_semester_dates`: `CHECK (end_date > start_date)`
- **Indexes**: `idx_semesters_academic_year` on (`academic_year_id`)

### 3.3 `students`
- **Purpose**: Master registry of all enrolled students.
- **Primary Key**: `student_id` (INT, Auto Increment)
- **Attributes**:
  - `roll_number` VARCHAR(30) NOT NULL UNIQUE
  - `first_name` VARCHAR(50) NOT NULL
  - `last_name` VARCHAR(50) NOT NULL
  - `email` VARCHAR(100) NOT NULL UNIQUE
  - `phone` VARCHAR(20) NULL
  - `date_of_birth` DATE NULL
  - `gender` ENUM('Male', 'Female', 'Other') NULL
  - `admission_date` DATE NOT NULL
  - `status` ENUM('Active', 'Inactive', 'Graduated', 'Suspended') NOT NULL DEFAULT 'Active'
- **Indexes**: `idx_students_status` on (`status`)

### 3.4 `subjects`
- **Purpose**: Master curriculum course directory.
- **Primary Key**: `subject_id` (INT, Auto Increment)
- **Attributes**:
  - `subject_code` VARCHAR(20) NOT NULL UNIQUE
  - `subject_name` VARCHAR(100) NOT NULL
  - `credits` DECIMAL(3, 1) NOT NULL DEFAULT 3.0
  - `department` VARCHAR(50) NOT NULL
- **Constraints**:
  - `chk_subject_credits`: `CHECK (credits > 0.0 AND credits <= 10.0)`
- **Indexes**: `idx_subjects_department` on (`department`)

### 3.5 `semester_subjects` (Subject Offerings)
- **Purpose**: Resolves the M:N relationship between `semesters` and `subjects`. Identifies a subject delivered in a particular term.
- **Primary Key**: `semester_subject_id` (INT, Auto Increment)
- **Foreign Keys**:
  - `semester_id` → `semesters(semester_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
  - `subject_id` → `subjects(subject_id)` (`ON DELETE RESTRICT ON UPDATE CASCADE`)
- **Attributes**:
  - `faculty_name` VARCHAR(100) NULL
- **Constraints**:
  - `uq_semester_subject`: `UNIQUE (semester_id, subject_id)`
- **Indexes**: `idx_sem_subj_semester`, `idx_sem_subj_subject`

### 3.6 `student_semesters` (Enrollments)
- **Purpose**: Manages student registration into academic terms.
- **Primary Key**: `enrollment_id` (INT, Auto Increment)
- **Foreign Keys**:
  - `student_id` → `students(student_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
  - `semester_id` → `semesters(semester_id)` (`ON DELETE RESTRICT ON UPDATE CASCADE`)
- **Attributes**:
  - `enrollment_date` DATE NOT NULL
  - `enrollment_status` ENUM('Enrolled', 'Completed', 'Dropped') NOT NULL DEFAULT 'Enrolled'
- **Constraints**:
  - `uq_student_semester_enrollment`: `UNIQUE (student_id, semester_id)`
- **Indexes**: `idx_enrollment_student`, `idx_enrollment_semester`, `idx_enrollment_status`

### 3.7 `assessments`
- **Purpose**: Evaluation components scheduled for a subject offering (e.g. Midterms, Assignments, Final Exams).
- **Primary Key**: `assessment_id` (INT, Auto Increment)
- **Foreign Key**: `semester_subject_id` → `semester_subjects(semester_subject_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
- **Attributes**:
  - `assessment_name` VARCHAR(100) NOT NULL
  - `assessment_type` ENUM('Exam', 'Quiz', 'Assignment', 'Project', 'Practical') NOT NULL DEFAULT 'Exam'
  - `max_marks` DECIMAL(5, 2) NOT NULL
  - `weightage_percentage` DECIMAL(5, 2) NOT NULL DEFAULT 100.00
  - `assessment_date` DATE NULL
- **Constraints**:
  - `uq_sem_subj_assessment`: `UNIQUE (semester_subject_id, assessment_name)`
  - `chk_assessment_max_marks`: `CHECK (max_marks > 0)`
  - `chk_assessment_weightage`: `CHECK (weightage_percentage > 0 AND weightage_percentage <= 100)`
- **Indexes**: `idx_assessments_sem_subj`, `idx_assessments_type`

### 3.8 `marks`
- **Purpose**: Records marks scored by an enrolled student in an assessment.
- **Primary Key**: `mark_id` (INT, Auto Increment)
- **Foreign Keys**:
  - `assessment_id` → `assessments(assessment_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
  - `enrollment_id` → `student_semesters(enrollment_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
- **Attributes**:
  - `marks_obtained` DECIMAL(5, 2) NOT NULL
  - `grade` VARCHAR(5) NULL
  - `remarks` VARCHAR(255) NULL
- **Constraints & Triggers**:
  - `uq_assessment_student_mark`: `UNIQUE (assessment_id, enrollment_id)`
  - `chk_marks_obtained`: `CHECK (marks_obtained >= 0)`
  - `trg_before_insert_marks` & `trg_before_update_marks`: Validates `marks_obtained <= max_marks` and confirms student semester enrollment matches the assessment offering semester.
- **Indexes**: `idx_marks_assessment`, `idx_marks_enrollment`

### 3.9 `attendance_sessions`
- **Purpose**: Individual classes/sessions conducted for a course offering.
- **Primary Key**: `session_id` (INT, Auto Increment)
- **Foreign Key**: `semester_subject_id` → `semester_subjects(semester_subject_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
- **Attributes**:
  - `session_date` DATE NOT NULL
  - `session_time` TIME NULL
  - `topic_covered` VARCHAR(255) NULL
  - `session_type` ENUM('Lecture', 'Lab', 'Tutorial') NOT NULL DEFAULT 'Lecture'
- **Constraints**:
  - `uq_session_date_time`: `UNIQUE (semester_subject_id, session_date, session_time)`
- **Indexes**: `idx_att_sessions_sem_subj`, `idx_att_sessions_date`

### 3.10 `attendance_records`
- **Purpose**: Student attendance log for a specific session.
- **Primary Key**: `attendance_id` (INT, Auto Increment)
- **Foreign Keys**:
  - `session_id` → `attendance_sessions(session_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
  - `enrollment_id` → `student_semesters(enrollment_id)` (`ON DELETE CASCADE ON UPDATE CASCADE`)
- **Attributes**:
  - `status` ENUM('Present', 'Absent', 'Late', 'Excused') NOT NULL DEFAULT 'Present'
  - `remarks` VARCHAR(255) NULL
- **Constraints & Triggers**:
  - `uq_session_student_attendance`: `UNIQUE (session_id, enrollment_id)`
  - `trg_before_insert_attendance_records` & `trg_before_update_attendance_records`: Validates student semester enrollment matches the attendance session offering semester.
- **Indexes**: `idx_att_records_session`, `idx_att_records_enrollment`, `idx_att_records_status`

---

## 4. Normalization Analysis (1NF to 3NF)

### 4.1 First Normal Form (1NF)
- **Atomic Values**: Every attribute holds atomic, indivisible scalar data (e.g. `roll_number`, `start_date`, `max_marks`). No repeating groups, arrays, or comma-separated lists are used.
- **Primary Keys**: Every table has a clearly defined primary key (`year_id`, `semester_id`, `student_id`, etc.) that uniquely identifies each row.

### 4.2 Second Normal Form (2NF)
- A relation is in 2NF if it is in 1NF and no non-prime attribute is partially dependent on any candidate key.
- By utilizing single-column surrogate primary keys (`AUTO_INCREMENT`) alongside composite candidate keys defined via `UNIQUE` constraints (`academic_year_id + semester_number`, `semester_id + subject_id`, `student_id + semester_id`, `assessment_id + enrollment_id`, `session_id + enrollment_id`), all non-prime attributes are fully functionally dependent on the primary key, eliminating partial dependencies.

### 4.3 Third Normal Form (3NF)
- A relation is in 3NF if it is in 2NF and there are no transitive functional dependencies ($X \to Y$ and $Y \to Z$ where $Z$ is non-prime and $Y$ is not a superkey).
- **Proof by entity decomposition**:
  - Student attributes (`email`, `first_name`, `status`) depend strictly on `student_id`. They are not repeated in `student_semesters` or `marks`.
  - Subject attributes (`credits`, `department`) depend strictly on `subject_id`. They are not duplicated in `semester_subjects` or `assessments`.
  - Academic calendar data (`start_date`, `end_date` of the academic year) resides in `academic_years` and is not repeated across semesters.
  - Grade and marks depend solely on (`assessment_id`, `enrollment_id`) through `marks`.
  - Hence, the entire schema is verified to satisfy **3NF**.

---

## 5. Referential Integrity & Cascade Rules Summary

| Parent Table | Child Table | Foreign Key Column | ON DELETE | ON UPDATE | Rationale |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `academic_years` | `semesters` | `academic_year_id` | **RESTRICT** | **CASCADE** | Prevent accidental deletion of an academic year if active semesters exist. |
| `semesters` | `semester_subjects` | `semester_id` | **CASCADE** | **CASCADE** | If a semester is removed, offerings are cleaned up. |
| `subjects` | `semester_subjects` | `subject_id` | **RESTRICT** | **CASCADE** | Protect courses from being deleted if they are part of a semester syllabus. |
| `students` | `student_semesters` | `student_id` | **CASCADE** | **CASCADE** | Deleting a student record cascades through enrollments cleanly. |
| `semesters` | `student_semesters` | `semester_id` | **RESTRICT** | **CASCADE** | Semester cannot be deleted while student enrollments exist. |
| `semester_subjects` | `assessments` | `semester_subject_id` | **CASCADE** | **CASCADE** | Subject offering removal cleans up associated exams/assessments. |
| `assessments` | `marks` | `assessment_id` | **CASCADE** | **CASCADE** | Deleting an assessment removes scored marks. |
| `student_semesters` | `marks` | `enrollment_id` | **CASCADE** | **CASCADE** | Student enrollment removal cleans up student's marks in that term. |
| `semester_subjects` | `attendance_sessions` | `semester_subject_id` | **CASCADE** | **CASCADE** | Subject offering removal cleans up session logs. |
| `attendance_sessions`| `attendance_records`| `session_id` | **CASCADE** | **CASCADE** | Removing a class session removes attendance records for that session. |
| `student_semesters` | `attendance_records` | `enrollment_id` | **CASCADE** | **CASCADE** | Student enrollment removal cleans up student's attendance records. |

---

## 6. Business Integrity Rules & Database Triggers

In standard relational SQL, cross-table integrity assertions cannot be expressed using column-level `CHECK` constraints because `CHECK` predicates are restricted to the attributes of the current row being evaluated. 

To enforce mission-critical academic business rules with complete referential and logical consistency at the database engine level, **MySQL Triggers** are implemented with `SIGNAL SQLSTATE '45000'`.

### 6.1 Marks Ceiling Validation (`marks_obtained <= max_marks`)
- **Trigger**: `trg_before_insert_marks` and `trg_before_update_marks`
- **Rule**: A student's scored mark cannot exceed the `max_marks` threshold defined in the parent `assessments` record.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: marks_obtained cannot exceed assessment max_marks'`

### 6.2 Marks Semester Consistency Validation
- **Trigger**: `trg_before_insert_marks` and `trg_before_update_marks`
- **Rule**: When recording marks, the student's enrolled `semester_id` (via `student_semesters`) must strictly match the offering `semester_id` of the course assessment (via `semester_subjects`). This prevents accidental cross-term grading errors.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match assessment semester offering'`

### 6.3 Attendance Semester Consistency Validation
- **Trigger**: `trg_before_insert_attendance_records` and `trg_before_update_attendance_records`
- **Rule**: A student can only have attendance recorded for class sessions belonging to the semester in which they are actively enrolled.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match attendance session semester offering'`

### 6.4 Assessment Maximum Marks Reduction Validation
- **Trigger**: `trg_before_update_assessments`
- **Rule**: Prevents reducing an assessment's `max_marks` below any existing `marks_obtained` record associated with that assessment.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Cannot reduce assessment max_marks below an existing marks_obtained record'`

### 6.5 Student Semester Enrollment Alteration Validation
- **Trigger**: `trg_before_update_student_semesters`
- **Rule**: Prevents altering `student_semesters.semester_id` if existing marks or attendance records for that enrollment belong to a different semester.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Cannot change enrollment semester while associated marks belong to a different semester'` or `'Integrity Violation: Cannot change enrollment semester while associated attendance records belong to a different semester'`

### 6.6 Semester Subject Offering Alteration Validation
- **Trigger**: `trg_before_update_semester_subjects`
- **Rule**: Prevents altering `semester_subjects.semester_id` if students enrolled in the original semester have already accrued marks or attendance in that offering.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Cannot change subject offering semester while associated student marks belong to a different semester'` or `'Integrity Violation: Cannot change subject offering semester while associated attendance records belong to a different semester'`

### 6.7 Attendance Session Offering Alteration Validation
- **Trigger**: `trg_before_update_attendance_sessions`
- **Rule**: Prevents reassigning an attendance session (`attendance_sessions.semester_subject_id`) to a course offering in a different semester while attendance records exist for enrolled students.
- **Violation Action**: Aborts statement with:
  `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Integrity Violation: Cannot reassign session to different semester with active attendance records'`

---

## 7. Migration & Testing Architecture
- **DDL Schema & Triggers**: [database/schema.sql](file:///D:/student-performance-analyzer/database/schema.sql)
- **Node.js Migration Runner**: [database/migrate.js](file:///D:/student-performance-analyzer/database/migrate.js)
  - Seamlessly parses multi-line triggers and `DELIMITER` commands.
  - Safe, idempotent, non-destructive execution using the active `mysql2` connection pool.
  - Inspects `INFORMATION_SCHEMA.TABLES`, `INFORMATION_SCHEMA.KEY_COLUMN_USAGE`, and `INFORMATION_SCHEMA.TRIGGERS`.
- **Automated ACID Test Suite**: [database/test_integrity.js](file:///D:/student-performance-analyzer/database/test_integrity.js)
  - Executes comprehensive unit tests for valid and invalid inserts/updates on marks and attendance.
  - Runs inside an isolated database transaction and executes `ROLLBACK` in `finally`, leaving 0 temporary test records behind.
