/*
 * Regalín — capa de API.
 * Recibe las peticiones de la web, protege el PIN con HMAC, controla abusos y
 * guarda con control de versiones (si dos personas guardan a la vez, se reintenta).
 * El "store" (dónde se guarda) se inyecta: Supabase en producción, archivos en local,
 * localStorage en la demo.
 *
 * store = {
 *   get(id)                     -> { doc, version } | null
 *   put(doc, version|null)      -> true | false   (false = otro guardó antes; null = crear nuevo)
 *   putPhoto(key, bytes, type)  -> void
 * }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.RegalinApi = factory(root.Core);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';

  const MAX_PHOTO = 2.5 * 1024 * 1024;
  const enc = new TextEncoder();

  function err(status, msg) { const e = new Error(msg); e.status = status; return e; }

  async function hmacHex(secret, msg) {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
    let out = '';
    for (let i = 0; i < sig.length; i++) out += sig[i].toString(16).padStart(2, '0');
    return out;
  }

  // Límite simple por IP (por instancia del servidor)
  function limiter() {
    const m = new Map();
    return function (key, max, ms) {
      const now = Date.now();
      let b = m.get(key);
      if (!b || now > b.reset) { b = { n: 0, reset: now + ms }; m.set(key, b); }
      if (m.size > 20000) for (const [k, v] of m) if (now > v.reset) m.delete(k);
      return ++b.n > max;
    };
  }

  function decodeImage(data) {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
    if (!m) throw err(400, 'Formato de foto no válido (usa JPG, PNG o WebP)');
    if (m[2].length > MAX_PHOTO * 1.37) throw err(413, 'La foto pesa demasiado');
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const magic = { jpeg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] }[m[1]];
    if (bytes.length < 100 || !magic.every(function (b, i) { return bytes[i] === b; })) throw err(400, 'El archivo no parece una imagen');
    return { bytes, ext: m[1] === 'jpeg' ? 'jpg' : m[1], type: 'image/' + m[1] };
  }

  function create(opts) {
    const store = opts.store;
    const secret = opts.secret || 'regalin';
    const log = opts.log || function () {};
    const limit = limiter();

    // Convierte el PIN en una huella atada a ese link: aunque se filtre la base, el PIN no se ve.
    async function prep(token, p) {
      p = Object.assign({}, p || {});
      if (p.pin) p.pinHash = /^\d{4}$/.test(String(p.pin)) ? await hmacHex(secret, token + ':' + p.pin) : 'x';
      if (p.newPin != null) {
        if (!/^\d{4}$/.test(String(p.newPin))) throw err(400, 'El PIN son 4 números');
        p.newPinHash = await hmacHex(secret, token + ':' + p.newPin);
      }
      delete p.pin; delete p.newPin;
      return p;
    }

    // Lee, aplica el cambio y guarda; si otro guardó en medio, espera un poco al azar y reintenta.
    async function mutate(id, fn) {
      for (let i = 0; i < 12; i++) {
        if (i) await new Promise(function (r) { setTimeout(r, 10 + Math.random() * 30 * i); });
        const row = await store.get(id);
        if (!row) throw err(404, 'Este sorteo no existe');
        const out = fn(row.doc);
        if (!out.changed) return out.result;
        if (await store.put(row.doc, row.version)) return out.result;
      }
      throw err(409, 'Hay mucha gente guardando a la vez. Intenta de nuevo.');
    }

    async function run(body, ip) {
      if (limit('all:' + ip, 300, 5 * 60000)) throw err(429, 'Demasiadas solicitudes. Espera un momento.');
      const op = body.op;

      if (op === 'create') {
        if (limit('create:' + ip, 15, 60 * 60000)) throw err(429, 'Creaste muchos sorteos. Prueba en una hora.');
        for (let i = 0; i < 3; i++) {
          const r = Core.createEvent(body.event || {});
          if (await store.put(r.doc, null)) return { adminToken: r.adminToken, myToken: r.myToken };
        }
        throw err(500, 'No se pudo crear el sorteo');
      }

      const parts = Core.splitToken(body.token);
      const id = parts[0], sec = parts[1];

      if (op === 'do') {
        const payload = await prep(body.token, body.payload);
        return mutate(id, function (doc) { return Core.handle(doc, sec, String(body.action || ''), payload); });
      }

      if (op === 'upload') {
        if (limit('up:' + ip, 40, 10 * 60000)) throw err(429, 'Subiste muchas fotos. Espera unos minutos.');
        const img = decodeImage(body.data);
        const payload = await prep(body.token, { pin: body.pin });
        const res = await mutate(id, function (doc) {
          const r = Core.handle(doc, sec, 'canUpload', payload);
          if (!r.result.ok) return r;
          const max = Math.max(60, doc.participants.length * 12);
          if ((doc.photos || 0) >= max) throw err(400, 'Este sorteo llegó al límite de fotos');
          doc.photos = (doc.photos || 0) + 1;
          return { result: r.result, changed: true };
        });
        if (!res.ok) throw err(401, 'Ingresa tu PIN para subir fotos');
        const key = id + '/' + Core.rid(16) + '.' + img.ext;
        await store.putPhoto(key, img.bytes, img.type);
        return { key };
      }

      // Link de grupo: el PIN se ata al link personal de esa persona (igual que en "do"),
      // así funciona igual entre al sorteo por el link de grupo o por su link personal.
      if (op === 'group') {
        const action = { claim: 'groupClaim', unlock: 'groupUnlock', report: 'groupReport' }[body.action];
        if (!action) throw err(404, 'Operación no encontrada');
        if (limit('group:' + ip, 200, 10 * 60000)) throw err(429, 'Demasiados intentos. Espera unos minutos.');
        const row = await store.get(id);
        if (!row) throw err(404, 'Este sorteo no existe');
        if (sec !== row.doc.joinCode) throw err(404, 'Link no válido');
        const p = (row.doc.participants || []).find(function (x) { return x.id === body.pid; });
        if (!p) throw err(404, 'Ese nombre ya no está en la lista');
        const ptoken = id + '.' + p.secret;
        const payload = { pid: p.id };
        if (action === 'groupClaim') {
          if (!/^\d{4}$/.test(String(body.pin || ''))) throw err(400, 'El PIN son 4 números');
          payload.newPinHash = await hmacHex(secret, ptoken + ':' + body.pin);
        }
        if (action === 'groupUnlock') payload.pinHash = /^\d{4}$/.test(String(body.pin || '')) ? await hmacHex(secret, ptoken + ':' + body.pin) : 'x';
        return mutate(id, function (doc) { return Core.handle(doc, sec, action, payload); });
      }

      throw err(404, 'Operación no encontrada');
    }

    // Devuelve siempre { status, body } y nunca lanza.
    async function handle(body, ip) {
      try {
        return { status: 200, body: await run(body || {}, ip || '?') };
      } catch (e) {
        const status = e.status || 500;
        if (status >= 500) log(e);
        return { status, body: { error: status >= 500 && status !== 503 ? 'Error del servidor. Intenta de nuevo.' : e.message } };
      }
    }

    return { handle };
  }

  return { create, hmacHex };
});
