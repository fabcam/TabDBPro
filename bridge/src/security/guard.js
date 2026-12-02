// Keyword-based read-only enforcement (first-line filter alongside the DB-level
// read-only transaction en db/query.js, que es la barrera real e infalible).
// Intentionally simple: reject on first suspicious keyword.
const WRITE_KEYWORDS = /^(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|GRANT|REVOKE|REPLACE|MERGE|CALL|EXEC|EXECUTE)\b/i;

const DANGEROUS_PATTERNS = [
  /;\s*(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|GRANT|REVOKE)/i, // stacked queries
];

// Quita whitespace y comentarios SQL (-- línea y /* bloque */) del INICIO del
// query, de forma repetida. Sin esto, `-- nota\nDELETE ...` o `/* x */ UPDATE ...`
// esquivaban el chequeo de keyword (el keyword dejaba de estar al principio).
function stripLeadingNoise(sql) {
  let s = sql;
  let prev;
  do {
    prev = s;
    s = s.replace(/^\s+/, '');          // espacios / saltos de línea
    s = s.replace(/^--[^\n]*\r?\n?/, ''); // comentario de línea
    s = s.replace(/^\/\*[\s\S]*?\*\//, ''); // comentario de bloque
  } while (s !== prev);
  return s;
}

export function checkReadOnly(sql) {
  const cleaned = stripLeadingNoise(sql);
  if (WRITE_KEYWORDS.test(cleaned)) {
    const keyword = cleaned.match(WRITE_KEYWORDS)[1].toUpperCase();
    throw Object.assign(new Error(`Query blocked: ${keyword} is not allowed in read-only mode`), { code: 'READONLY' });
  }
  // Las stacked queries pueden esconder el `;` detrás de comentarios: escaneamos
  // también la versión sin comentarios iniciales además del SQL crudo.
  for (const pattern of DANGEROUS_PATTERNS) {
    if (pattern.test(sql) || pattern.test(cleaned)) {
      throw Object.assign(new Error('Query blocked: potentially dangerous pattern detected'), { code: 'DANGEROUS' });
    }
  }
}

export function checkLocalhost(req) {
  const host = req.headers.host || '';
  const origin = req.headers.origin || '';
  const ip = req.ip || req.socket?.remoteAddress || '';

  const allowedIps = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
  const isLocalIp = allowedIps.some((a) => ip.includes(a));
  // Si viene un Origin, exigimos que sea DevTools o una extensión de Chrome.
  // Ausencia de Origin (p.ej. curl) no se bloquea acá — de eso se ocupa el token.
  const isLocalOrigin = !origin || origin.startsWith('devtools://') || origin.startsWith('chrome-extension://');

  if (!isLocalIp) {
    throw Object.assign(new Error('Access denied: bridge only accepts connections from localhost'), { code: 'FORBIDDEN' });
  }
  if (!isLocalOrigin) {
    throw Object.assign(new Error(`Access denied: origin "${origin}" is not allowed`), { code: 'FORBIDDEN' });
  }
  return true;
}
