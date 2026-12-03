-- =============================================================================
-- Migration: 03_system_settings.sql
-- Description: Stores configurable institutional application settings
--              (e.g., configurable attendance threshold percentage, default 75.00).
-- =============================================================================

CREATE TABLE IF NOT EXISTS system_settings (
    setting_key VARCHAR(64) PRIMARY KEY,
    setting_value VARCHAR(255) NOT NULL,
    description VARCHAR(255) NULL,
    updated_by INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_system_settings_updated_by FOREIGN KEY (updated_by)
        REFERENCES users(user_id)
        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO system_settings (setting_key, setting_value, description)
VALUES (
    'attendance_threshold_percentage',
    '75.00',
    'Configurable minimum evaluated attendance percentage threshold (default 75.00%; institutional setting, not an official VIT rule).'
);
