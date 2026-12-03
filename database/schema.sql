-- =============================================================================
-- Student Academic Performance Analyzer - Relational Database Schema
-- Database: student_performance_db
-- Target RDBMS: MySQL 8.0+
-- Storage Engine: InnoDB (Full ACID compliance & Foreign Key enforcement)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Table: academic_years
-- Description: Stores academic calendar years (e.g. 2024-2025).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS academic_years (
    year_id INT AUTO_INCREMENT PRIMARY KEY,
    year_name VARCHAR(20) NOT NULL UNIQUE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_academic_year_dates CHECK (end_date > start_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. Table: semesters
-- Description: Stores academic terms/semesters linked to an academic year.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS semesters (
    semester_id INT AUTO_INCREMENT PRIMARY KEY,
    academic_year_id INT NOT NULL,
    semester_number TINYINT UNSIGNED NOT NULL,
    term_name VARCHAR(50) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_semesters_academic_year FOREIGN KEY (academic_year_id)
        REFERENCES academic_years(year_id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT uq_academic_year_semester UNIQUE (academic_year_id, semester_number),
    CONSTRAINT chk_semester_number CHECK (semester_number BETWEEN 1 AND 12),
    CONSTRAINT chk_semester_dates CHECK (end_date > start_date),
    INDEX idx_semesters_academic_year (academic_year_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. Table: students
-- Description: Stores master profiles for all registered students.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS students (
    student_id INT AUTO_INCREMENT PRIMARY KEY,
    roll_number VARCHAR(30) NOT NULL UNIQUE,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NOT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    phone VARCHAR(20) NULL,
    date_of_birth DATE NULL,
    gender ENUM('Male', 'Female', 'Other') NULL,
    admission_date DATE NOT NULL,
    status ENUM('Active', 'Inactive', 'Graduated', 'Suspended') NOT NULL DEFAULT 'Active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_students_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. Table: subjects
-- Description: Master catalog of courses and academic subjects.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subjects (
    subject_id INT AUTO_INCREMENT PRIMARY KEY,
    subject_code VARCHAR(20) NOT NULL UNIQUE,
    subject_name VARCHAR(100) NOT NULL,
    credits DECIMAL(3, 1) NOT NULL DEFAULT 3.0,
    department VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_subject_credits CHECK (credits > 0.0 AND credits <= 10.0),
    INDEX idx_subjects_department (department)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. Table: semester_subjects
-- Description: Junction table mapping subjects offered in a specific semester.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS semester_subjects (
    semester_subject_id INT AUTO_INCREMENT PRIMARY KEY,
    semester_id INT NOT NULL,
    subject_id INT NOT NULL,
    faculty_name VARCHAR(100) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_sem_subj_semester FOREIGN KEY (semester_id)
        REFERENCES semesters(semester_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_sem_subj_subject FOREIGN KEY (subject_id)
        REFERENCES subjects(subject_id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT uq_semester_subject UNIQUE (semester_id, subject_id),
    INDEX idx_sem_subj_semester (semester_id),
    INDEX idx_sem_subj_subject (subject_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 6. Table: student_semesters (Enrollments)
-- Description: Records student enrollments into specific academic semesters.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_semesters (
    enrollment_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    semester_id INT NOT NULL,
    enrollment_date DATE NOT NULL,
    enrollment_status ENUM('Enrolled', 'Completed', 'Dropped') NOT NULL DEFAULT 'Enrolled',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_enrollment_student FOREIGN KEY (student_id)
        REFERENCES students(student_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_enrollment_semester FOREIGN KEY (semester_id)
        REFERENCES semesters(semester_id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT uq_student_semester_enrollment UNIQUE (student_id, semester_id),
    INDEX idx_enrollment_student (student_id),
    INDEX idx_enrollment_semester (semester_id),
    INDEX idx_enrollment_status (enrollment_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 7. Table: assessments
-- Description: Evaluation components (exams, quizzes, assignments) for subjects.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assessments (
    assessment_id INT AUTO_INCREMENT PRIMARY KEY,
    semester_subject_id INT NOT NULL,
    assessment_name VARCHAR(100) NOT NULL,
    assessment_type ENUM('Exam', 'Quiz', 'Assignment', 'Project', 'Practical') NOT NULL DEFAULT 'Exam',
    max_marks DECIMAL(5, 2) NOT NULL,
    weightage_percentage DECIMAL(5, 2) NOT NULL DEFAULT 100.00,
    assessment_date DATE NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_assessments_sem_subj FOREIGN KEY (semester_subject_id)
        REFERENCES semester_subjects(semester_subject_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT uq_sem_subj_assessment UNIQUE (semester_subject_id, assessment_name),
    CONSTRAINT chk_assessment_max_marks CHECK (max_marks > 0),
    CONSTRAINT chk_assessment_weightage CHECK (weightage_percentage > 0 AND weightage_percentage <= 100),
    INDEX idx_assessments_sem_subj (semester_subject_id),
    INDEX idx_assessments_type (assessment_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 8. Table: marks
-- Description: Individual scores achieved by enrolled students on assessments.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS marks (
    mark_id INT AUTO_INCREMENT PRIMARY KEY,
    assessment_id INT NOT NULL,
    enrollment_id INT NOT NULL,
    marks_obtained DECIMAL(5, 2) NOT NULL,
    grade VARCHAR(5) NULL,
    remarks VARCHAR(255) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_marks_assessment FOREIGN KEY (assessment_id)
        REFERENCES assessments(assessment_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_marks_enrollment FOREIGN KEY (enrollment_id)
        REFERENCES student_semesters(enrollment_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT uq_assessment_student_mark UNIQUE (assessment_id, enrollment_id),
    CONSTRAINT chk_marks_obtained CHECK (marks_obtained >= 0),
    INDEX idx_marks_assessment (assessment_id),
    INDEX idx_marks_enrollment (enrollment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 9. Table: attendance_sessions
-- Description: Class sessions conducted for a subject offering in a semester.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_sessions (
    session_id INT AUTO_INCREMENT PRIMARY KEY,
    semester_subject_id INT NOT NULL,
    session_date DATE NOT NULL,
    session_time TIME NULL,
    topic_covered VARCHAR(255) NULL,
    session_type ENUM('Lecture', 'Lab', 'Tutorial') NOT NULL DEFAULT 'Lecture',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_att_sessions_sem_subj FOREIGN KEY (semester_subject_id)
        REFERENCES semester_subjects(semester_subject_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT uq_session_date_time UNIQUE (semester_subject_id, session_date, session_time),
    INDEX idx_att_sessions_sem_subj (semester_subject_id),
    INDEX idx_att_sessions_date (session_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 10. Table: attendance_records
-- Description: Individual attendance status for students for each session.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance_records (
    attendance_id INT AUTO_INCREMENT PRIMARY KEY,
    session_id INT NOT NULL,
    enrollment_id INT NOT NULL,
    status ENUM('Present', 'Absent', 'Late', 'Excused') NOT NULL DEFAULT 'Present',
    remarks VARCHAR(255) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_att_records_session FOREIGN KEY (session_id)
        REFERENCES attendance_sessions(session_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_att_records_enrollment FOREIGN KEY (enrollment_id)
        REFERENCES student_semesters(enrollment_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT uq_session_student_attendance UNIQUE (session_id, enrollment_id),
    INDEX idx_att_records_session (session_id),
    INDEX idx_att_records_enrollment (enrollment_id),
    INDEX idx_att_records_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- BUSINESS INTEGRITY TRIGGERS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_insert_marks
-- Description:
--   1. Ensures marks_obtained <= assessment max_marks.
--   2. Ensures student semester enrollment matches the assessment semester offering.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_insert_marks;
DELIMITER $$
CREATE TRIGGER trg_before_insert_marks
BEFORE INSERT ON marks
FOR EACH ROW
BEGIN
    DECLARE v_max_marks DECIMAL(5, 2);
    DECLARE v_assessment_semester_id INT;
    DECLARE v_student_semester_id INT;

    -- Fetch assessment max_marks and semester offering
    SELECT a.max_marks, ss.semester_id
    INTO v_max_marks, v_assessment_semester_id
    FROM assessments a
    JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
    WHERE a.assessment_id = NEW.assessment_id;

    -- Fetch student enrollment semester
    SELECT semester_id
    INTO v_student_semester_id
    FROM student_semesters
    WHERE enrollment_id = NEW.enrollment_id;

    -- 1. Validate marks ceiling
    IF NEW.marks_obtained > v_max_marks THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: marks_obtained cannot exceed assessment max_marks';
    END IF;

    -- 2. Validate semester consistency
    IF v_student_semester_id != v_assessment_semester_id THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match assessment semester offering';
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_marks
-- Description:
--   1. Ensures marks_obtained <= assessment max_marks on updates.
--   2. Ensures student semester enrollment matches assessment semester offering on updates.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_marks;
DELIMITER $$
CREATE TRIGGER trg_before_update_marks
BEFORE UPDATE ON marks
FOR EACH ROW
BEGIN
    DECLARE v_max_marks DECIMAL(5, 2);
    DECLARE v_assessment_semester_id INT;
    DECLARE v_student_semester_id INT;

    SELECT a.max_marks, ss.semester_id
    INTO v_max_marks, v_assessment_semester_id
    FROM assessments a
    JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
    WHERE a.assessment_id = NEW.assessment_id;

    SELECT semester_id
    INTO v_student_semester_id
    FROM student_semesters
    WHERE enrollment_id = NEW.enrollment_id;

    IF NEW.marks_obtained > v_max_marks THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: marks_obtained cannot exceed assessment max_marks';
    END IF;

    IF v_student_semester_id != v_assessment_semester_id THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match assessment semester offering';
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_insert_attendance_records
-- Description:
--   Ensures student semester enrollment matches attendance session semester offering.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_insert_attendance_records;
DELIMITER $$
CREATE TRIGGER trg_before_insert_attendance_records
BEFORE INSERT ON attendance_records
FOR EACH ROW
BEGIN
    DECLARE v_session_semester_id INT;
    DECLARE v_student_semester_id INT;

    SELECT ss.semester_id
    INTO v_session_semester_id
    FROM attendance_sessions ats
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    WHERE ats.session_id = NEW.session_id;

    SELECT semester_id
    INTO v_student_semester_id
    FROM student_semesters
    WHERE enrollment_id = NEW.enrollment_id;

    IF v_student_semester_id != v_session_semester_id THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match attendance session semester offering';
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_attendance_records
-- Description:
--   Ensures student semester enrollment matches attendance session semester offering on updates.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_attendance_records;
DELIMITER $$
CREATE TRIGGER trg_before_update_attendance_records
BEFORE UPDATE ON attendance_records
FOR EACH ROW
BEGIN
    DECLARE v_session_semester_id INT;
    DECLARE v_student_semester_id INT;

    SELECT ss.semester_id
    INTO v_session_semester_id
    FROM attendance_sessions ats
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    WHERE ats.session_id = NEW.session_id;

    SELECT semester_id
    INTO v_student_semester_id
    FROM student_semesters
    WHERE enrollment_id = NEW.enrollment_id;

    IF v_student_semester_id != v_session_semester_id THEN
        SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Integrity Violation: Student semester enrollment does not match attendance session semester offering';
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_assessments
-- Description:
--   Prevents reducing assessment max_marks below any existing marks_obtained record.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_assessments;
DELIMITER $$
CREATE TRIGGER trg_before_update_assessments
BEFORE UPDATE ON assessments
FOR EACH ROW
BEGIN
    IF NEW.max_marks < OLD.max_marks THEN
        IF EXISTS (
            SELECT 1 FROM marks 
            WHERE assessment_id = OLD.assessment_id 
              AND marks_obtained > NEW.max_marks
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot reduce assessment max_marks below an existing marks_obtained record';
        END IF;
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_student_semesters
-- Description:
--   Prevents changing student_semesters.semester_id if existing marks or attendance
--   records would become inconsistent with the new semester.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_student_semesters;
DELIMITER $$
CREATE TRIGGER trg_before_update_student_semesters
BEFORE UPDATE ON student_semesters
FOR EACH ROW
BEGIN
    IF NEW.semester_id != OLD.semester_id THEN
        -- Check marks consistency
        IF EXISTS (
            SELECT 1 
            FROM marks m
            JOIN assessments a ON m.assessment_id = a.assessment_id
            JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
            WHERE m.enrollment_id = OLD.enrollment_id
              AND ss.semester_id != NEW.semester_id
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot change enrollment semester while associated marks belong to a different semester';
        END IF;

        -- Check attendance consistency
        IF EXISTS (
            SELECT 1
            FROM attendance_records ar
            JOIN attendance_sessions ats ON ar.session_id = ats.session_id
            JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
            WHERE ar.enrollment_id = OLD.enrollment_id
              AND ss.semester_id != NEW.semester_id
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot change enrollment semester while associated attendance records belong to a different semester';
        END IF;
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_semester_subjects
-- Description:
--   Prevents changing semester_subjects.semester_id if existing marks or attendance
--   records would become inconsistent with the new semester.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_semester_subjects;
DELIMITER $$
CREATE TRIGGER trg_before_update_semester_subjects
BEFORE UPDATE ON semester_subjects
FOR EACH ROW
BEGIN
    IF NEW.semester_id != OLD.semester_id THEN
        -- Check marks consistency
        IF EXISTS (
            SELECT 1
            FROM assessments a
            JOIN marks m ON a.assessment_id = m.assessment_id
            JOIN student_semesters sem ON m.enrollment_id = sem.enrollment_id
            WHERE a.semester_subject_id = OLD.semester_subject_id
              AND sem.semester_id != NEW.semester_id
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot change subject offering semester while associated student marks belong to a different semester';
        END IF;

        -- Check attendance consistency
        IF EXISTS (
            SELECT 1
            FROM attendance_sessions ats
            JOIN attendance_records ar ON ats.session_id = ar.session_id
            JOIN student_semesters sem ON ar.enrollment_id = sem.enrollment_id
            WHERE ats.semester_subject_id = OLD.semester_subject_id
              AND sem.semester_id != NEW.semester_id
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot change subject offering semester while associated attendance records belong to a different semester';
        END IF;
    END IF;
END$$
DELIMITER ;

-- -----------------------------------------------------------------------------
-- Trigger: trg_before_update_attendance_sessions
-- Description:
--   Prevents changing an attendance session's semester_subject_id if existing
--   attendance records would become inconsistent with the new subject offering semester.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_before_update_attendance_sessions;
DELIMITER $$
CREATE TRIGGER trg_before_update_attendance_sessions
BEFORE UPDATE ON attendance_sessions
FOR EACH ROW
BEGIN
    IF NEW.semester_subject_id != OLD.semester_subject_id THEN
        IF EXISTS (
            SELECT 1
            FROM attendance_records ar
            JOIN student_semesters sem ON ar.enrollment_id = sem.enrollment_id
            CROSS JOIN semester_subjects new_ss
            WHERE ar.session_id = OLD.session_id
              AND new_ss.semester_subject_id = NEW.semester_subject_id
              AND sem.semester_id != new_ss.semester_id
        ) THEN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Integrity Violation: Cannot reassign session to different semester with active attendance records';
        END IF;
    END IF;
END$$
DELIMITER ;
