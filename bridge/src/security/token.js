// Token de autenticación local del bridge.
//
// El bridge solo filtraba por IP de origen (localhost), así que CUALQUIER proceso
// local (curl, otra extensión, un paquete npm malicioso) podía pegarle a
// 127.0.0.1:47321 y llamar /query, /configure o bajar dumps. Este token exige que
// el que llama conozca un secreto guardado en disco con permisos 0600: un atacante
// necesitaría poder leer ese archivo, y si puede, ya tiene acceso a tu entorno.
//
// El token se genera una sola vez y persiste. La extensión lo lee de la config
// (el usuario lo pega una vez; lo imprime scripts/install-service.sh) y lo manda
// en el header `Authorization: Bearer <token>`.

import crypto from 'crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

// Misma lógica de DATA_DIR que db/tunnel.js: junto al binario empaquetado, o en
// la carpeta data/ del repo en desarrollo.
const DATA_DIR = process.pkg
  ? resolve(dirname(process.execPath), 'data')
  : resolve(fileURLToPath(import.meta.url), '../../../../data');
const TOKEN_FILE = resolve(DATA_DIR, 'token');

let cached = null;

/** Devuelve el token, creándolo (y persistiéndolo con 0600) la primera vez. */
export function getToken() {
  if (cached) return cached;

  try {
    if (existsSync(TOKEN_FILE)) {
      const t = readFileSync(TOKEN_FILE, 'utf8').trim();
      if (t) { cached = t; return t; }
    }
  } catch { /* lo regeneramos abajo */ }

  const t = crypto.randomBytes(32).toString('hex');
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
    chmodSync(TOKEN_FILE, 0o600); // por si el archivo ya existía con otros permisos
  } catch (err) {
    console.error(`[auth] No pude persistir el token en ${TOKEN_FILE}: ${err.message}`);
  }
  cached = t;
  return t;
}

/** Ruta del archivo de token (para que el instalador lo imprima). */
export const TOKEN_PATH = TOKEN_FILE;

/** Comparación en tiempo constante del token presentado contra el real. */
export function tokenMatches(presented) {
  const real = getToken();
  if (typeof presented !== 'string' || presented.length !== real.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(real));
  } catch {
    return false;
  }
}
