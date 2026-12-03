const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

/**
 * Connects to MongoDB Atlas using the URI from environment variables.
 * Does not repeat connection attempts if already connected.
 * Preserves and safely logs underlying error details without exposing credentials.
 * @returns {Promise<{success: boolean, message: string, database?: string, host?: string}>}
 */
const connectMongoDB = async () => {
  const uri = process.env.MONGODB_URI;

  if (!uri || !uri.trim()) {
    return {
      success: false,
      message: 'MONGODB_URI is not configured in .env'
    };
  }

  // Detect unreplaced placeholder
  if (uri.includes('<db_password>') || uri.includes('<password>')) {
    console.error('MongoDB Diagnostic: MONGODB_URI contains unreplaced password placeholder (<db_password>).');
    return {
      success: false,
      message: 'MONGODB_URI contains unreplaced password placeholder'
    };
  }

  // Avoid reconnecting if already connected
  if (mongoose.connection.readyState === 1) {
    return {
      success: true,
      message: 'MongoDB is already connected',
      database: mongoose.connection.name,
      host: mongoose.connection.host
    };
  }

  try {
    const conn = await mongoose.connect(uri.trim());
    return {
      success: true,
      message: 'Connected to MongoDB Atlas',
      database: conn.connection.name,
      host: conn.connection.host
    };
  } catch (error) {
    // Safely sanitize error message in case it contains URI components
    const safeErrorMessage = (error.message || '').replace(/:([^:@/]+)@/, ':****@');

    console.error('MongoDB Connection Error Details:');
    console.error(`  name:     ${error.name || 'N/A'}`);
    console.error(`  message:  ${safeErrorMessage}`);
    console.error(`  code:     ${error.code !== undefined ? error.code : 'undefined'}`);
    console.error(`  codeName: ${error.codeName !== undefined ? error.codeName : 'undefined'}`);
    if (error.cause) {
      console.error(`  cause:    ${error.cause.message || error.cause}`);
    }

    let diagnosticReason = safeErrorMessage;
    if (error.name === 'MongoParseError') {
      diagnosticReason = 'Invalid connection string format (Special characters in password like @ must be URL-encoded as %40)';
    } else if (error.code === 8000 || error.message?.includes('auth')) {
      diagnosticReason = 'Authentication failed (Check username, password, or URL-encoding of special characters)';
    } else if (error.name === 'MongooseServerSelectionError') {
      diagnosticReason = 'Server selection error (Check IP Access List / Network Access in Atlas)';
    } else if (error.message?.includes('ENOTFOUND') || error.message?.includes('querySrv')) {
      diagnosticReason = 'DNS SRV resolution failure (Check cluster hostname)';
    }

    console.error(`MongoDB Diagnostic: ${diagnosticReason}`);
    return {
      success: false,
      message: diagnosticReason
    };
  }
};

/**
 * Checks the current connection state of Mongoose.
 * @returns {{connected: boolean, state: string, database: string|null, host: string|null}}
 */
const getMongoStatus = () => {
  const stateMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };

  const state = mongoose.connection.readyState;
  const isReady = state === 1;

  return {
    connected: isReady,
    state: stateMap[state] || 'unknown',
    database: isReady ? mongoose.connection.name : null,
    host: isReady ? mongoose.connection.host : null
  };
};

module.exports = {
  connectMongoDB,
  getMongoStatus,
  mongoose
};
