const mysql = require('mysql2/promise');
const dotenv = require('dotenv');

dotenv.config();

// Create connection pool
const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'student_performance_db',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

/**
 * Tests actual MySQL database connectivity using a real SQL query.
 * @returns {Promise<{success: boolean, databaseName?: string, mysqlVersion?: string, error?: string}>}
 */
const testConnection = async () => {
  try {
    const [rows] = await pool.query('SELECT DATABASE() AS databaseName, VERSION() AS mysqlVersion');
    const result = rows && rows[0] ? rows[0] : {};
    return {
      success: true,
      databaseName: result.databaseName,
      mysqlVersion: result.mysqlVersion
    };
  } catch (error) {
    return {
      success: false,
      error: error.message
    };
  }
};

module.exports = {
  pool,
  testConnection
};
