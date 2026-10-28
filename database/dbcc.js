'use strict';
const mysql = require('mysql');
function pool(suffix = '') {
  const config = {
    host: process.env['DB_HOST' + suffix],
    port: Number(process.env['DB_PORT' + suffix] || 3306),
    user: process.env['DB_USER' + suffix],
    password: process.env['DB_PASSWORD' + suffix],
    database: process.env['DB_DATABASE' + suffix],
    timezone: process.env.DB_TIMEZONE_OFFSET || '+00:00',
    charset: 'utf8mb4_general_ci',
    connectionLimit: 10,
    queueLimit: 100,
    waitForConnections: true,
    connectTimeout: 10000,
    supportBigNumbers: true,
    bigNumberStrings: true,
  };
  const db = mysql.createPool(config);
  db.on('connection', (conn) => {
    conn.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED', (err) => {
      if (err) conn.destroy();
    });
    conn.query('SET time_zone=?', [process.env.DB_TIMEZONE_OFFSET || '+00:00'], (err) => {
      if (err) conn.destroy();
    });
  });
  db.on('error', (err) =>
    console.error(
      JSON.stringify({
        event: 'database_error',
        database: suffix ? 'infrastructure' : 'application',
        code: err.code || 'ERROR',
      }),
    ),
  );
  return db;
}
const dbcc = pool();
const dbcc_ext = process.env.DB_HOST2 ? pool('2') : null;
async function end() {
  await Promise.all(
    [dbcc, dbcc_ext].filter(Boolean).map((db) => new Promise((resolve) => db.end(resolve))),
  );
}
module.exports = { dbcc, dbcc_ext, end };
