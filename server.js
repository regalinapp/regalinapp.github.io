'use strict';
/*
 * Regalín — servidor LOCAL para probar en tu computadora (sin Supabase).
 * Usa exactamente la misma lógica (core.js + api.js) que la función de Supabase,
 * pero guarda en la carpeta data/.
 *   node server.js   →   http://localhost:3000
 * También sirve para alojarlo en un servidor propio (VPS) si algún día lo prefieres.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const RegalinApi = require('./supabase/functions/_shared/api.js');

const PORT = Number(process.env.PORT) || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const WEB = path.join(__dirname, 'web');
const SHARED = path.join(__dirname, 'supabase', 'functions', '_shared');
fs.mkdirSync(path.join(DATA, 'events'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'uploads'), { recursive: true });

const SECRET_FILE = path.join(DATA, '.secret');
if (!fs.existsSync(SECRET_FILE)) fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
const SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();

// Guardado en archivos, con el mismo contrato que Supabase (versión para evitar choques)
const fileOf = id => path.join(DATA, 'events', id + '.json');
const store = {
  async get(id) {
    if (!/^[a-z0-9]{8}$/.test(id) || !fs.existsSync(fileOf(id))) return null;
    return JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
  },
  async put(doc, version) {
    const cur = await this.get(doc.id);
    if (version == null ? cur : (!cur || cur.version !== version)) return false;
    const tmp = fileOf(doc.id) + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ doc, version: (version || 0) + 1 }));
    fs.renameSync(tmp, fileOf(doc.id));
    return true;
  },
  async putPhoto(key, bytes) {
    const f = path.join(DATA, 'uploads', key);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, bytes, { flag: 'wx' });
  }
};
const api = RegalinApi.create({ store, secret: SECRET, log: e => console.error(e) });

const SECURITY = {
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
};
function send(res, status, body, type, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': type }, SECURITY, extra || {}));
  res.end(body);
}
const JS = 'application/javascript; charset=utf-8';
const STATIC = {
  '/': [path.join(WEB, 'index.html'), 'text/html; charset=utf-8'],
  '/index.html': [path.join(WEB, 'index.html'), 'text/html; charset=utf-8'],
  '/app.js': [path.join(WEB, 'app.js'), JS],
  '/core.js': [path.join(SHARED, 'core.js'), JS],
  '/api.js': [path.join(SHARED, 'api.js'), JS]
};
const LOCAL_CONFIG = "window.REGALIN_CONFIG = { API_URL: '/api', PHOTO_BASE: '/uploads/' };\n";
const IMG = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (req.method === 'POST' && p === '/api') {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 3.6 * 1024 * 1024) { send(res, 413, '{"error":"Archivo demasiado grande"}', 'application/json'); req.destroy(); } else chunks.push(c); });
    req.on('end', async () => {
      if (res.headersSent) return;
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return send(res, 400, '{"error":"Datos no válidos"}', 'application/json'); }
      const out = await api.handle(body, req.socket.remoteAddress);
      send(res, out.status, JSON.stringify(out.body), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido', 'text/plain; charset=utf-8');
  if (p === '/config.js') return send(res, 200, LOCAL_CONFIG, JS, { 'Cache-Control': 'no-cache' });
  const up = /^\/uploads\/([a-z0-9]{8}\/[a-z0-9]{16})\.(jpg|png|webp)$/.exec(p);
  if (up) {
    const f = path.join(DATA, 'uploads', up[1] + '.' + up[2]);
    if (!fs.existsSync(f)) return send(res, 404, 'No encontrada', 'text/plain; charset=utf-8');
    return send(res, 200, fs.readFileSync(f), IMG[up[2]], { 'Cache-Control': 'public, max-age=31536000, immutable' });
  }
  const s = STATIC[p];
  if (s) return send(res, 200, fs.readFileSync(s[0]), s[1], { 'Cache-Control': 'no-cache' });
  send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
}).listen(PORT, () => console.log('Regalín (local) en http://localhost:' + PORT));
