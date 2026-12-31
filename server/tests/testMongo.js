const fs = require('node:fs');
const mongoose = require('mongoose');

const WINDOWS_MONGOD_PATH = 'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe';

/**
 * Connects Mongoose for one test suite and returns a function that disconnects.
 *
 * In CI, MONGO_URI points at the mongo service container, so it is reused.
 * Elsewhere an in-memory server is started: the tests delete data, so they must
 * never run against a developer's own MONGO_URI.
 */
async function connectTestMongo(dbName) {
  let server;
  let uri = process.env.CI ? process.env.MONGO_URI : undefined;

  if (!uri) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    if (process.platform === 'win32' && fs.existsSync(WINDOWS_MONGOD_PATH)) {
      process.env.MONGOMS_SYSTEM_BINARY = WINDOWS_MONGOD_PATH;
    }
    server = await MongoMemoryServer.create();
    uri = server.getUri();
  }

  await mongoose.connect(uri, { dbName });
  await mongoose.connection.dropDatabase();

  return async () => {
    await mongoose.disconnect();
    if (server) await server.stop();
  };
}

module.exports = { connectTestMongo };
