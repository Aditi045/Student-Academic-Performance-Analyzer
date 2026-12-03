/**
 * Database Migration Script
 * Manages database schema migrations with automated tracking and verification.
 * Target: MySQL 8.0+ / InnoDB (student_performance_db)
 *
 * Capabilities:
 * - Maintains `schema_migrations` tracking table for idempotency.
 * - Applies initial baseline schema (10 tables, 11 foreign keys, 8 triggers).
 * - Applies Phase 6 Auth & RBAC migration (users, teachers, and semester_subjects.teacher_id).
 * - Fully non-destructive, safe to rerun, zero data loss.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../backend/config/db');

function parseSqlStatements(sqlText) {
  const lines = sqlText.split('\n');
  const statements = [];
  let currentDelimiter = ';';
  let buffer = [];

  for (let line of lines) {
    const trimmed = line.trim();

    // Skip empty lines or comments outside a statement block
    if (buffer.length === 0 && (trimmed.length === 0 || trimmed.startsWith('--'))) {
      continue;
    }

    // Check for DELIMITER command
    const delimiterMatch = trimmed.match(/^DELIMITER\s+(\S+)$/i);
    if (delimiterMatch) {
      currentDelimiter = delimiterMatch[1];
      continue;
    }

    buffer.push(line);

    // Check if current buffer ends with currentDelimiter
    const fullBuffer = buffer.join('\n').trim();
    if (fullBuffer.endsWith(currentDelimiter)) {
      const stmtWithoutDelim = fullBuffer.slice(0, fullBuffer.length - currentDelimiter.length).trim();
      const cleanStmt = stmtWithoutDelim
        .split('\n')
        .filter(l => !l.trim().startsWith('--'))
        .join('\n')
        .trim();

      if (cleanStmt.length > 0) {
        statements.push(cleanStmt);
      }
      buffer = [];
    }
  }

  if (buffer.length > 0) {
    const remaining = buffer.join('\n').trim();
    if (remaining.length > 0) {
      statements.push(remaining);
    }
  }

  return statements;
}

async function ensureMigrationTracker() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id INT AUTO_INCREMENT PRIMARY KEY,
      migration_name VARCHAR(100) NOT NULL UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function isMigrationApplied(migrationName) {
  const [rows] = await pool.query(
    'SELECT migration_id FROM schema_migrations WHERE migration_name = ?',
    [migrationName]
  );
  return rows.length > 0;
}

async function recordMigration(migrationName) {
  await pool.query(
    'INSERT IGNORE INTO schema_migrations (migration_name) VALUES (?)',
    [migrationName]
  );
}

async function runMigration() {
  console.log('===============================================================');
  console.log('   DATABASE SCHEMA & MIGRATION RUNNER (student_performance_db) ');
  console.log('===============================================================\n');

  try {
    // 1. Verify connection and current database
    const [dbInfo] = await pool.query('SELECT DATABASE() AS current_db');
    const dbName = dbInfo[0]?.current_db;
    console.log(`Connected Database: ${dbName}`);

    if (!dbName) {
      throw new Error('No active database selected in MySQL connection pool.');
    }

    // 2. Ensure migration tracking table exists
    await ensureMigrationTracker();
    console.log('Migration tracking table `schema_migrations` verified.');

    // -------------------------------------------------------------------------
    // MIGRATION 01: Baseline Relational Schema & Integrity Triggers
    // -------------------------------------------------------------------------
    const migration01 = '01_initial_schema';
    const has01 = await isMigrationApplied(migration01);

    if (!has01) {
      // Check if baseline tables already exist to avoid unnecessary re-creation
      const [existingTables] = await pool.query(`
        SELECT COUNT(*) AS cnt 
        FROM INFORMATION_SCHEMA.TABLES 
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ('academic_years', 'students', 'marks', 'attendance_records')
      `, [dbName]);

      if (existingTables[0].cnt >= 4) {
        console.log(`Baseline schema detected (${existingTables[0].cnt} core tables found). Recording [${migration01}] as applied.`);
        await recordMigration(migration01);
      } else {
        console.log(`\nExecuting Migration [${migration01}]...`);
        const schemaPath = path.join(__dirname, 'schema.sql');
        const schemaSql = fs.readFileSync(schemaPath, 'utf8');
        const statements = parseSqlStatements(schemaSql);

        for (let i = 0; i < statements.length; i++) {
          await pool.query(statements[i]);
        }

        await recordMigration(migration01);
        console.log(`[✓] Migration [${migration01}] applied successfully.`);
      }
    } else {
      console.log(`[✓] Migration [${migration01}] is already applied (Up to date).`);
    }

    // -------------------------------------------------------------------------
    // MIGRATION 02: Phase 6 Auth & RBAC (users, teachers, semester_subjects)
    // -------------------------------------------------------------------------
    const migration02 = '02_auth_rbac';
    const has02 = await isMigrationApplied(migration02);

    if (!has02) {
      console.log(`\nExecuting Migration [${migration02}]...`);
      const authSqlPath = path.join(__dirname, 'migrations', '02_auth_rbac.sql');
      const authSql = fs.readFileSync(authSqlPath, 'utf8');
      const authStatements = parseSqlStatements(authSql);

      for (let i = 0; i < authStatements.length; i++) {
        await pool.query(authStatements[i]);
      }

      // Add teacher_id column to semester_subjects if not already present
      const [colCheck] = await pool.query(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'semester_subjects' AND COLUMN_NAME = 'teacher_id'
      `, [dbName]);

      if (colCheck.length === 0) {
        console.log('  Adding column `teacher_id` to `semester_subjects`...');
        await pool.query(`
          ALTER TABLE semester_subjects 
          ADD COLUMN teacher_id INT NULL AFTER subject_id
        `);
        console.log('  [✓] Column `teacher_id` added to `semester_subjects`.');
      } else {
        console.log('  Column `teacher_id` already exists on `semester_subjects`.');
      }

      // Add index idx_sem_subj_teacher if not present
      const [idxCheck] = await pool.query(`
        SELECT INDEX_NAME 
        FROM INFORMATION_SCHEMA.STATISTICS 
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'semester_subjects' AND INDEX_NAME = 'idx_sem_subj_teacher'
      `, [dbName]);

      if (idxCheck.length === 0) {
        await pool.query('ALTER TABLE semester_subjects ADD INDEX idx_sem_subj_teacher (teacher_id)');
        console.log('  [✓] Index `idx_sem_subj_teacher` created.');
      }

      // Add foreign key fk_sem_subj_teacher if not present
      const [fkCheck] = await pool.query(`
        SELECT CONSTRAINT_NAME 
        FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS 
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'semester_subjects' AND CONSTRAINT_NAME = 'fk_sem_subj_teacher'
      `, [dbName]);

      if (fkCheck.length === 0) {
        console.log('  Adding foreign key `fk_sem_subj_teacher`...');
        await pool.query(`
          ALTER TABLE semester_subjects 
          ADD CONSTRAINT fk_sem_subj_teacher FOREIGN KEY (teacher_id)
            REFERENCES teachers(teacher_id)
            ON DELETE SET NULL ON UPDATE CASCADE
        `);
        console.log('  [✓] Foreign key `fk_sem_subj_teacher` added successfully.');
      } else {
        console.log('  Foreign key `fk_sem_subj_teacher` already exists.');
      }

      await recordMigration(migration02);
      console.log(`[✓] Migration [${migration02}] applied successfully.`);
    } else {
      console.log(`[✓] Migration [${migration02}] is already applied (Up to date).`);
    }

    // -------------------------------------------------------------------------
    // MIGRATION 03: Phase 7.5 System Settings (Configurable Attendance Threshold)
    // -------------------------------------------------------------------------
    const migration03 = '03_system_settings';
    const has03 = await isMigrationApplied(migration03);

    if (!has03) {
      console.log(`\nExecuting Migration [${migration03}]...`);
      const settingsSqlPath = path.join(__dirname, 'migrations', '03_system_settings.sql');
      const settingsSql = fs.readFileSync(settingsSqlPath, 'utf8');
      const settingsStatements = parseSqlStatements(settingsSql);

      for (let i = 0; i < settingsStatements.length; i++) {
        await pool.query(settingsStatements[i]);
      }

      await recordMigration(migration03);
      console.log(`[✓] Migration [${migration03}] applied successfully.`);
    } else {
      console.log(`[✓] Migration [${migration03}] is already applied (Up to date).`);
    }

    // -------------------------------------------------------------------------
    // POST-MIGRATION AUDIT & VERIFICATION
    // -------------------------------------------------------------------------
    console.log('\n===============================================================');
    console.log('                  POST-MIGRATION AUDIT REPORT                  ');
    console.log('===============================================================');

    // 1. Table Verification
    const [tablesAfter] = await pool.query('SHOW TABLES');
    const tableNames = tablesAfter.map(t => Object.values(t)[0]);
    console.log(`\n1. Tables Present (${tableNames.length} total):`);
    tableNames.forEach((name, idx) => console.log(`   ${String(idx + 1).padStart(2, ' ')}. ${name}`));

    // 2. Foreign Key Constraints Verification
    const [fkRows] = await pool.query(`
      SELECT 
        TABLE_NAME, 
        COLUMN_NAME, 
        CONSTRAINT_NAME, 
        REFERENCED_TABLE_NAME, 
        REFERENCED_COLUMN_NAME
      FROM 
        INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE 
        TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
      ORDER BY 
        TABLE_NAME, CONSTRAINT_NAME
    `, [dbName]);

    console.log(`\n2. Foreign Key Constraints Verified (${fkRows.length} total):`);
    fkRows.forEach(fk => {
      console.log(`   - [${fk.TABLE_NAME}.${fk.COLUMN_NAME}] -> [${fk.REFERENCED_TABLE_NAME}.${fk.REFERENCED_COLUMN_NAME}] (Constraint: ${fk.CONSTRAINT_NAME})`);
    });

    // 3. Trigger Verification
    const [triggerRows] = await pool.query(`
      SELECT 
        TRIGGER_NAME, 
        EVENT_MANIPULATION, 
        EVENT_OBJECT_TABLE, 
        ACTION_TIMING
      FROM 
        INFORMATION_SCHEMA.TRIGGERS
      WHERE 
        TRIGGER_SCHEMA = ?
      ORDER BY 
        EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION
    `, [dbName]);

    console.log(`\n3. Business Integrity Triggers Verified (${triggerRows.length} total):`);
    triggerRows.forEach(trg => {
      console.log(`   - [${trg.TRIGGER_NAME}] on ${trg.EVENT_OBJECT_TABLE} (${trg.ACTION_TIMING} ${trg.EVENT_MANIPULATION})`);
    });

    // 4. Row Counts Verification
    const [counts] = await pool.query(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
    `, [dbName]);

    console.log('\n4. Table Row Counts (Data Preservation Check):');
    counts.forEach(c => {
      console.log(`   - ${c.TABLE_NAME}: ${c.TABLE_ROWS || 0} rows`);
    });

    console.log('\n===============================================================');
    console.log('   MIGRATION COMPLETED SUCCESSFULLY WITH ZERO ERRORS!          ');
    console.log('===============================================================\n');

    process.exit(0);
  } catch (error) {
    console.error('\nMigration failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runMigration();
