const mysql = require('mysql2/promise');
const cfg = require('./config');

const pool = mysql.createPool({
  host: cfg.db.host,
  port: cfg.db.port,
  user: cfg.db.user,
  password: cfg.db.password,
  database: cfg.db.database,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true, // DECIMAL → number (los montos no superan la precisión de un double)
  dateStrings: true,    // DATETIME/DATE como texto 'YYYY-MM-DD HH:MM:SS', sin conversiones de zona en JS
});

// Cada conexión nueva usa la zona horaria del negocio para NOW() y CURRENT_TIMESTAMP
pool.pool.on('connection', (conn) => conn.query(`SET time_zone = ${mysql.escape(cfg.db.timezone)}`));

/**
 * Ejecuta una consulta y devuelve las filas (SELECT) o el resultado (INSERT/UPDATE).
 * Placeholders posicionales `?`; `SET ?` acepta un objeto.
 * Todas las funciones de servicios reciben un `q` con esta firma para poder correr dentro o fuera de una transacción.
 */
async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

/** Corre `fn(q)` dentro de una transacción. Si `fn` lanza, hace rollback. */
async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const q = async (sql, params = []) => (await conn.query(sql, params))[0];
    const r = await fn(q);
    await conn.commit();
    return r;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { pool, query, tx };
