import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.js';
import { healthRoutes } from './routes/health.js';
import { queryRoutes } from './routes/query.js';
import { schemaRoutes } from './routes/schema.js';
import { configureRoutes } from './routes/configure.js';
import { testRoutes } from './routes/test.js';
import { checkLocalhost } from './security/guard.js';
import { getToken, tokenMatches, TOKEN_PATH } from './security/token.js';
import { closePool } from './db/pool.js';

(async () => {
  const loggerOpts = process.pkg
    ? { level: 'info' }
    : { transport: { target: 'pino-pretty', options: { colorize: true } }, level: 'info' };

  const fastify = Fastify({
    logger: loggerOpts,
    // Bind only to localhost — no external interfaces
    host: '127.0.0.1',
  });

  // CORS: only allow Chrome DevTools and chrome-extension origins
  await fastify.register(cors, {
    origin: (origin, cb) => {
      if (!origin || origin.startsWith('devtools://') || origin.startsWith('chrome-extension://')) {
        cb(null, true);
      } else {
        cb(new Error('Not allowed by CORS'), false);
      }
    },
    methods: ['GET', 'POST', 'OPTIONS'],
  });

  // Enforce localhost on every request (belt-and-suspenders with host binding)
  fastify.addHook('onRequest', async (req, reply) => {
    try {
      checkLocalhost(req);
    } catch (err) {
      reply.status(403).send({ ok: false, error: err.message });
    }
  });

  // Token de auth: el filtro por IP no distingue a la extensión de cualquier otro
  // proceso local. Exigimos `Authorization: Bearer <token>` en todas las rutas
  // salvo /health (para que la extensión pueda detectar el bridge sin token) y
  // los preflight OPTIONS de CORS (que no llevan Authorization).
  getToken(); // asegura que el token exista en disco al arrancar
  fastify.log.info(`[auth] Bridge token activo (${TOKEN_PATH})`);
  fastify.addHook('onRequest', async (req, reply) => {
    if (req.method === 'OPTIONS') return;
    if (req.url.split('?')[0] === '/health') return;

    const auth = req.headers.authorization || '';
    const presented = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!tokenMatches(presented)) {
      reply.status(401).send({
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'Missing or invalid bridge token. Pegá el token del bridge en ⚙ Settings (lo imprime scripts/install-service.sh).',
      });
    }
  });

  await fastify.register(healthRoutes);
  await fastify.register(configureRoutes);
  await fastify.register(testRoutes);
  await fastify.register(queryRoutes);
  await fastify.register(schemaRoutes);

  const shutdown = async () => {
    fastify.log.info('Shutting down bridge...');
    await fastify.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  try {
    await fastify.listen({ port: config.port, host: '127.0.0.1' });
    const connSummary = config.connections.length === 1
      ? `DB: ${config.connections[0].type.padEnd(10)} Read-only: ${config.readOnly}`
      : `Connections: ${config.connections.length}    Read-only: ${config.readOnly}`;
    fastify.log.info(`
┌─────────────────────────────────────────────┐
│  TabDB Pro bridge running                   │
│  http://localhost:${config.port}                  │
│  ${connSummary.padEnd(43)}│
└─────────────────────────────────────────────┘
    `);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
})();
