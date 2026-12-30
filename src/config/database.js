const { Pool, types } = require('pg');

// Return BIGINT (COUNT, SUM) as JS numbers and NUMERIC as floats for seamless API compatibility
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

const isVercel =
  process.env.VERCEL === '1' ||
  process.env.VERCEL === 'true' ||
  !!process.env.NOW_REGION;

const connectionString =
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.SUPABASE_DB_URL;

if (!connectionString) {
  console.warn(
    'WARNING: DATABASE_URL is not set. PostgreSQL queries will fail until DATABASE_URL is configured.'
  );
}

const useSsl =
  connectionString &&
  !connectionString.includes('localhost') &&
  !connectionString.includes('127.0.0.1') &&
  !connectionString.includes('sslmode=disable');

const pool = new Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: isVercel ? 5 : 10,
  idleTimeoutMillis: 15000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

/**
 * Execute a parameterized SQL query using either a transaction client or the shared pool
 */
async function query(text, params = [], client = null) {
  const runner = client || pool;
  return runner.query(text, params);
}

/**
 * Fetch a single row or null
 */
async function getOne(text, params = [], client = null) {
  const res = await query(text, params, client);
  return res.rows[0] || null;
}

/**
 * Fetch all matching rows
 */
async function getAll(text, params = [], client = null) {
  const res = await query(text, params, client);
  return res.rows;
}

/**
 * Execute a write statement (INSERT/UPDATE/DELETE) and return { rowCount, rows }
 */
async function execute(text, params = [], client = null) {
  const res = await query(text, params, client);
  return { rowCount: res.rowCount, rows: res.rows };
}

/**
 * Execute an async callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 * Guarantees atomicity and prevents race conditions when paired with SELECT ... FOR UPDATE.
 */
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    throw err;
  } finally {
    client.release();
  }
}

async function closePool() {
  await pool.end();
}

module.exports = {
  pool,
  query,
  getOne,
  getAll,
  execute,
  transaction,
  closePool
};
