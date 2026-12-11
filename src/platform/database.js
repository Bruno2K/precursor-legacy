'use strict';
function query(db, sql, params = []) {
  return new Promise((resolve, reject) =>
    db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))),
  );
}
function connection(pool) {
  return new Promise((resolve, reject) =>
    pool.getConnection((err, conn) => (err ? reject(err) : resolve(conn))),
  );
}
async function transaction(
  pool,
  fn,
  { readCommitted = false, repeatableRead = false, retryDeadlocks = true } = {},
  attempt = 0,
) {
  const conn = await connection(pool);
  let released = false;
  try {
    if (repeatableRead) await query(conn, 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    else if (readCommitted) await query(conn, 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await new Promise((resolve, reject) =>
      conn.beginTransaction((err) => (err ? reject(err) : resolve())),
    );
    const result = await fn(conn);
    await new Promise((resolve, reject) => conn.commit((err) => (err ? reject(err) : resolve())));
    return result;
  } catch (err) {
    await new Promise((resolve) => conn.rollback(resolve));
    if (retryDeadlocks && err.code === 'ER_LOCK_DEADLOCK' && attempt < 2) {
      conn.release();
      released = true;
      await new Promise((resolve) => setTimeout(resolve, 25 + Math.floor(Math.random() * 50)));
      return transaction(pool, fn, { readCommitted, repeatableRead, retryDeadlocks }, attempt + 1);
    }
    throw err;
  } finally {
    if (!released) conn.release();
  }
}
async function withLock(pool, name, fn, seconds = 5) {
  const conn = await connection(pool);
  let locked = false;
  try {
    const rows = await query(conn, 'SELECT GET_LOCK(?,?) AS acquired', [name, seconds]);
    if (Number(rows[0].acquired) !== 1) {
      const err = new Error('Operação concorrente; tente novamente');
      err.code = 'CONFLICT';
      throw err;
    }
    locked = true;
    return await fn();
  } finally {
    if (locked) await query(conn, 'SELECT RELEASE_LOCK(?)', [name]).catch(() => {});
    conn.release();
  }
}
module.exports = { query, transaction, withLock };
