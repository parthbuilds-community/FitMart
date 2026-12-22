const crypto = require('node:crypto');
const fs = require('node:fs');
const mongoose = require('mongoose');

const WINDOWS_MONGOD_PATH = 'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe';

let mongoServer;

/**
 * Connect Mongoose to a throwaway test database.
 * Uses MONGO_URI when set (the mongo:7 service in CI), otherwise starts
 * mongodb-memory-server.
 */
async function connectTestDb() {
  let uri = process.env.MONGO_URI;

  if (!uri) {
    if (process.platform === 'win32' && fs.existsSync(WINDOWS_MONGOD_PATH)) {
      process.env.MONGOMS_SYSTEM_BINARY = WINDOWS_MONGOD_PATH;
    }
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongoServer = await MongoMemoryServer.create();
    uri = mongoServer.getUri();
  }

  // Unique name per suite: the tests wipe collections, so they must never touch
  // a real database or another suite's data on a shared server.
  await mongoose.connect(uri, { dbName: `fitmart_test_${crypto.randomUUID()}` });
}

async function disconnectTestDb() {
  // Skip the drop if connecting failed, so the original error stays visible.
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
  await mongoServer?.stop();
}

module.exports = { connectTestDb, disconnectTestDb };
