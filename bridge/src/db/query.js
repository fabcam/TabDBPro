import { getPool, getCurrentConnType, getCurrentReadOnly } from './pool.js';
import { checkReadOnly } from '../security/guard.js';

export async function executeQuery(sql, params = []) {
  const readOnly = getCurrentReadOnly();
  if (readOnly) checkReadOnly(sql);

  const pool = await getPool();
  const type = getCurrentConnType();
  const startMs = Date.now();

  if (type === 'postgres') {
    const client = await pool.connect();
    try {
      // Backstop a nivel DB: envolvemos en una transacción READ ONLY explícita.
      // Cualquier escritura (aunque esquive el guard de keywords) la rechaza el
      // motor con "cannot execute ... in a read-only transaction".
      // Nota: `SET LOCAL` sin BEGIN no persistía (cada query es su propia txn),
      // así que el enfoque anterior no protegía nada.
      if (readOnly) await client.query('BEGIN TRANSACTION READ ONLY');
      try {
        const result = await client.query({ text: sql, values: params, rowMode: 'array' });
        if (readOnly) await client.query('COMMIT');
        return {
          fields: result.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
          rows: result.rows,
          rowCount: result.rowCount,
          durationMs: Date.now() - startMs,
        };
      } catch (err) {
        if (readOnly) { try { await client.query('ROLLBACK'); } catch {} }
        throw err;
      }
    } finally {
      client.release();
    }
  } else {
    if (readOnly) {
      // MySQL no tenía ningún backstop a nivel DB. Lo agregamos con
      // START TRANSACTION READ ONLY: una escritura dispara error 1792
      // "Cannot execute statement in a READ ONLY transaction".
      const conn = await pool.getConnection();
      try {
        await conn.query('START TRANSACTION READ ONLY');
        try {
          const [rows, fields] = await conn.execute(sql, params);
          await conn.query('COMMIT');
          return {
            fields: (fields || []).map((f) => ({ name: f.name, dataTypeID: f.columnType })),
            rows: Array.isArray(rows) ? rows.map((r) => Object.values(r)) : [],
            rowCount: Array.isArray(rows) ? rows.length : 0,
            durationMs: Date.now() - startMs,
          };
        } catch (err) {
          try { await conn.query('ROLLBACK'); } catch {}
          throw err;
        }
      } finally {
        conn.release();
      }
    }
    const [rows, fields] = await pool.execute(sql, params);
    return {
      fields: (fields || []).map((f) => ({ name: f.name, dataTypeID: f.columnType })),
      rows: Array.isArray(rows) ? rows.map((r) => Object.values(r)) : [],
      rowCount: Array.isArray(rows) ? rows.length : 0,
      durationMs: Date.now() - startMs,
    };
  }
}
