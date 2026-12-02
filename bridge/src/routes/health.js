import { getPool, getCurrentConnType, getCurrentConnectionName, getCurrentReadOnly, getCurrentDatabase } from '../db/pool.js';
import { config } from '../config.js';

export async function healthRoutes(fastify) {
  fastify.get('/health', async (req, reply) => {
    if (config.connections.length === 0) {
      return {
        ok: true,
        status: 'unconfigured',
        db: { type: null, status: 'unconfigured' },
        connection: null,
        database: null,
        multipleConnections: false,
        readOnly: true,
        version: '0.5.0',
      };
    }

    const type = getCurrentConnType();
    let dbStatus = 'unknown';
    let dbError = null;
    try {
      // Timeout corto: con una DB o túnel SSH inalcanzable, el SELECT 1 (o el
      // armado del pool/túnel) podía colgarse ~20s y la extensión lo leía como
      // "bridge caído". Acotamos a 3s para distinguir "bridge arriba, DB
      // inalcanzable" de "bridge caído".
      await Promise.race([
        (async () => {
          const pool = await getPool();
          if (type === 'postgres') await pool.query('SELECT 1');
          else await pool.execute('SELECT 1');
        })(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('DB health check timed out (3s)')), 3000)),
      ]);
      dbStatus = 'connected';
    } catch (err) {
      dbStatus = 'error';
      dbError = err.message;
    }

    const healthy = dbStatus === 'connected';
    reply.status(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'error',
      db: { type, status: dbStatus, error: dbError },
      connection: getCurrentConnectionName(),
      database: getCurrentDatabase(),
      multipleConnections: config.connections.length > 1,
      readOnly: getCurrentReadOnly(),
      version: '0.5.0',
    });
  });
}
