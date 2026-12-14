/*
 * Regalín — lógica del sorteo (sin acceso a red ni a disco).
 * La misma copia corre en la función de Supabase (Deno), en el servidor local (Node)
 * y en la demo del navegador, así las reglas son idénticas en todos lados.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LIMITS = { parts: 150, wishes: 6, asks: 10, text: 300 };
  const ALPH = 'abcdefghijkmnpqrstuvwxyz23456789';
  const config = { allowDataPhotos: false };

  // Azar: en el navegador usa crypto; el servidor lo reemplaza con crypto.randomInt
  let rand = function (n) {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const a = new Uint32Array(1);
      const lim = Math.floor(0x100000000 / n) * n;
      do { crypto.getRandomValues(a); } while (a[0] >= lim);
      return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  };
  function setRandom(fn) { rand = fn; }

  function rid(len) { let s = ''; for (let i = 0; i < len; i++) s += ALPH[rand(ALPH.length)]; return s; }
  function fail(msg, status) { const e = new Error(msg); e.status = status || 400; throw e; }
  function clean(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  function num(v, min, max) { const n = Math.round(Number(v) || 0); return Math.min(max, Math.max(min, n)); }
  function phone(v) { return String(v || '').replace(/[^\d+]/g, '').slice(0, 16); }
  function date(v) { v = String(v || ''); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
  function link(v) {
    v = clean(v, 500);
    if (!v) return '';
    if (!/^https:\/\/[^\s<>"']+$/i.test(v)) fail('El link debe empezar con https://');
    return v;
  }
  // Una foto se guarda como clave "<idSorteo>/<16 letras>.jpg"; la web arma la URL completa.
  function photo(v, doc) {
    v = String(v || '');
    if (!v) return '';
    if (/^[a-z0-9]{8}\/[a-z0-9]{16}\.(jpg|png|webp)$/.test(v) && v.indexOf(doc.id + '/') === 0) return v;
    if (config.allowDataPhotos && /^data:image\/(jpeg|png|webp|svg\+xml)[;,]/.test(v) && v.length < 600000) return v;
    fail('Foto no válida');
  }

  function splitToken(t) {
    const m = /^([a-z0-9]{8})\.([a-z0-9]{10,20})$/.exec(String(t || ''));
    if (!m) fail('Link no válido', 404);
    return [m[1], m[2]];
  }

  // Lista de nombres pegada: uno por línea (o separados por coma), sin numeración ni viñetas
  function parseNames(v) {
    const raw = Array.isArray(v) ? v : String(v || '').split(/\r?\n|[,;]/);
    return raw.map(function (n) { return clean(String(n).replace(/^\s*(\d+\s*[.)\-:]|[-•*·])\s*/, ''), 40); })
      .filter(Boolean).slice(0, LIMITS.parts);
  }

  // ---------- Crear ----------
  // mode "full": amigo secreto con inscripción, listas de deseos y mensajes.
  // mode "direct": el organizador pega la lista de nombres, se sortea al instante y
  //                 cada persona recibe su link personal (sin inscripción).
  function createEvent(inp) {
    inp = inp || {};
    const name = clean(inp.name, 60) || fail('Ponle un nombre al sorteo');
    const mode = inp.mode === 'direct' ? 'direct' : 'full';
    const doc = {
      v: 1, id: rid(8), name, mode,
      date: date(inp.date), budget: num(inp.budget, 0, 100000), message: clean(inp.message, 280),
      createdAt: Date.now(), adminSecret: rid(20), joinCode: rid(10),
      participants: [], exclusions: [], drawnAt: null, assign: {}, messages: []
    };
    if (mode === 'direct') {
      const names = parseNames(inp.names);
      if (names.length < 3) fail('Escribe al menos 3 nombres, uno por línea');
      names.forEach(function (n) { addPerson(doc, n, ''); });
      draw(doc);
      return { doc, adminToken: doc.id + '.' + doc.adminSecret, myToken: null };
    }
    let myToken = null;
    if (inp.plays) {
      const p = addPerson(doc, inp.organizer || 'Organizador', '');
      p.organizer = true;
      myToken = doc.id + '.' + p.secret;
    }
    return { doc, adminToken: doc.id + '.' + doc.adminSecret, myToken };
  }

  function addPerson(doc, name, tel) {
    name = clean(name, 40) || fail('Escribe un nombre');
    if (doc.drawnAt) fail('El sorteo ya se hizo. Rehazlo para sumar personas.');
    if (doc.participants.length >= LIMITS.parts) fail('Máximo ' + LIMITS.parts + ' personas por sorteo');
    if (doc.participants.some(function (p) { return p.name.toLowerCase() === name.toLowerCase(); }))
      fail('Ya hay alguien llamado ' + name + '. Agrégale una inicial.');
    const p = {
      id: rid(6), secret: rid(20), name, phone: phone(tel), joinedAt: Date.now(),
      pin: null, fails: 0, lockUntil: 0,
      prefs: { talla: '', zapatos: '', colores: '', gustos: '', evitar: '' },
      wishes: [], seen: false, bought: false
    };
    doc.participants.push(p);
    return p;
  }

  // ---------- Sorteo: un solo círculo A→B→C→…→A ----------
  // Nadie se saca a sí mismo, nadie queda en un "intercambio cerrado" de 2
  // y se respetan las parejas que no deben tocarse.
  function draw(doc) {
    const ids = doc.participants.map(function (p) { return p.id; });
    if (ids.length < 3) fail('Se necesitan al menos 3 personas para sortear');
    const bad = new Set();
    doc.exclusions.forEach(function (x) { bad.add(x[0] + '|' + x[1]); bad.add(x[1] + '|' + x[0]); });
    for (let t = 0; t < 20000; t++) {
      for (let i = ids.length - 1; i > 0; i--) { const j = rand(i + 1); const k = ids[i]; ids[i] = ids[j]; ids[j] = k; }
      let ok = true;
      for (let i = 0; i < ids.length && ok; i++) if (bad.has(ids[i] + '|' + ids[(i + 1) % ids.length])) ok = false;
      if (ok) {
        doc.assign = {};
        ids.forEach(function (id, i) { doc.assign[id] = ids[(i + 1) % ids.length]; });
        doc.drawnAt = Date.now();
        return;
      }
    }
    fail('Con estas reglas no hay combinación posible. Quita una regla o suma personas.');
  }

  function resetDraw(doc) {
    doc.assign = {}; doc.drawnAt = null; doc.messages = [];
    doc.participants.forEach(function (p) { p.seen = false; p.seenAt = null; p.bought = false; });
  }

  // ---------- Vistas ----------
  function info(doc) {
    return { id: doc.id, name: doc.name, mode: doc.mode || 'full', date: doc.date, budget: doc.budget, message: doc.message,
      count: doc.participants.length, drawn: !!doc.drawnAt, drawnAt: doc.drawnAt };
  }
  function byId(doc, id) { return doc.participants.find(function (p) { return p.id === id; }); }

  function adminView(doc) {
    return Object.assign(info(doc), {
      joinToken: doc.id + '.' + doc.joinCode,
      participants: doc.participants.map(function (p) {
        return { id: p.id, name: p.name, phone: p.phone, token: doc.id + '.' + p.secret, organizer: !!p.organizer,
          wishes: p.wishes.length, hasPin: !!p.pin, seen: p.seen, bought: p.bought,
          claimedAt: p.claimedAt || null, reported: p.reported || null };
      }),
      exclusions: doc.exclusions.slice()
    });
  }

  function meView(doc, p) {
    const gid = doc.assign[p.id];
    const g = gid ? byId(doc, gid) : null;
    return Object.assign(info(doc), {
      me: { id: p.id, name: p.name, prefs: p.prefs, wishes: p.wishes, seen: p.seen, seenAt: p.seenAt || null, bought: p.bought, hasPin: !!p.pin },
      giftee: g ? { name: g.name, prefs: g.prefs, wishes: g.wishes } : null,
      asked: doc.messages.filter(function (m) { return m.from === p.id; }).map(function (m) { return { id: m.id, q: m.q, a: m.a, at: m.at }; }),
      inbox: doc.messages.filter(function (m) { return m.to === p.id; }).map(function (m) { return { id: m.id, q: m.q, a: m.a, at: m.at }; })
    });
  }

  // ---------- PIN ----------
  // El PIN nunca llega aquí en claro: api.js lo convierte antes en una huella HMAC (pinHash).
  // Devuelve true si puede pasar. Cuenta intentos fallidos y bloquea 15 min tras 5.
  function pinGate(doc, p, pinHash) {
    if (!p.pin) return true;
    if (Date.now() < p.lockUntil) fail('Demasiados intentos. Prueba de nuevo en 15 minutos.', 429);
    if (pinHash && pinHash === p.pin) { p.fails = 0; return true; }
    if (pinHash) { p.fails = (p.fails || 0) + 1; if (p.fails >= 5) { p.fails = 0; p.lockUntil = Date.now() + 15 * 60000; } }
    return false;
  }
  function newPin(d) { const h = String(d.newPinHash || ''); if (!/^[a-z0-9]{16,128}$/i.test(h)) fail('El PIN son 4 números'); return h; }

  // ---------- Acciones ----------
  // handle(doc, secreto, acción, datos) → { result, changed }
  function handle(doc, secret, action, d) {
    d = d || {};
    if (secret === doc.adminSecret) return asAdmin(doc, action, d);
    if (secret === doc.joinCode) return asGuest(doc, action, d);
    const p = doc.participants.find(function (x) { return x.secret === secret; });
    if (!p) fail('Este link ya no es válido', 404);
    return asPerson(doc, p, action, d);
  }

  function asAdmin(doc, action, d) {
    switch (action) {
      case 'admin': return { result: adminView(doc), changed: false };
      case 'updateEvent':
        doc.name = clean(d.name, 60) || doc.name; doc.date = date(d.date); doc.budget = num(d.budget, 0, 100000); doc.message = clean(d.message, 280);
        break;
      case 'addParticipant': addPerson(doc, d.name, d.phone); break;
      case 'addParticipants': {
        const names = parseNames(d.names);
        if (!names.length) fail('Escribe al menos un nombre');
        names.forEach(function (n) { addPerson(doc, n, ''); });
        break;
      }
      case 'removeParticipant': {
        if (doc.drawnAt) fail('Rehaz el sorteo antes de quitar a alguien');
        doc.participants = doc.participants.filter(function (p) { return p.id !== d.id; });
        doc.exclusions = doc.exclusions.filter(function (x) { return x[0] !== d.id && x[1] !== d.id; });
        break;
      }
      case 'addExclusion': {
        if (doc.drawnAt) fail('Rehaz el sorteo antes de cambiar las reglas');
        if (!byId(doc, d.a) || !byId(doc, d.b) || d.a === d.b) fail('Elige dos personas distintas');
        if (doc.exclusions.some(function (x) { return (x[0] === d.a && x[1] === d.b) || (x[0] === d.b && x[1] === d.a); })) fail('Esa regla ya existe');
        if (doc.exclusions.length >= 40) fail('Demasiadas reglas');
        doc.exclusions.push([d.a, d.b]);
        break;
      }
      case 'removeExclusion':
        if (doc.drawnAt) fail('Rehaz el sorteo antes de cambiar las reglas');
        doc.exclusions.splice(num(d.index, 0, 999), 1);
        break;
      case 'resetPin': {
        // Si alguien olvidó su PIN. La persona lo notará porque su link ya no lo pide.
        const p = byId(doc, d.id) || fail('Persona no encontrada', 404);
        p.pin = null; p.fails = 0; p.lockUntil = 0; p.claimedAt = null; p.reported = null;
        break;
      }
      case 'reassign': {
        // Cambiarle el resultado a una persona (por si alguien más vio el suyo):
        // intercambia su amigo secreto con el de alguien que todavía no abrió el suyo.
        if (!doc.drawnAt) fail('Aún no hay sorteo');
        const p = byId(doc, d.id) || fail('Persona no encontrada', 404);
        const bad = new Set();
        doc.exclusions.forEach(function (x) { bad.add(x[0] + '|' + x[1]); bad.add(x[1] + '|' + x[0]); });
        const a = doc.assign[p.id];
        const options = doc.participants.filter(function (q) {
          const b = doc.assign[q.id];
          return q.id !== p.id && !q.seen && b !== p.id && a !== q.id && !bad.has(p.id + '|' + b) && !bad.has(q.id + '|' + a);
        });
        if (!options.length) fail('No hay nadie que aún no haya abierto su resultado para hacer el intercambio.');
        const q = options[rand(options.length)];
        doc.assign[p.id] = doc.assign[q.id];
        doc.assign[q.id] = a;
        p.seen = false; p.seenAt = null; p.bought = false; p.reported = null;
        doc.messages = doc.messages.filter(function (m) { return m.from !== p.id && m.from !== q.id; });
        break;
      }
      case 'restart': {
        // Sorteo directo, después de una prueba: borra PINs, quién ya vio y las parejas,
        // cambia los links personales (los de la prueba dejan de servir) y vuelve a sortear.
        // El link del grupo y el del organizador siguen iguales.
        if (doc.mode !== 'direct') fail('Acción no permitida', 403);
        resetDraw(doc);
        doc.participants.forEach(function (p) {
          p.secret = rid(20); p.pin = null; p.fails = 0; p.lockUntil = 0; p.claimedAt = null; p.reported = null;
        });
        draw(doc);
        break;
      }
      case 'draw': if (doc.drawnAt) fail('El sorteo ya se hizo'); draw(doc); break;
      case 'resetDraw': resetDraw(doc); break;
      default: fail('Acción no permitida', 403);
    }
    return { result: adminView(doc), changed: true };
  }

  // Link de grupo del sorteo directo: cada uno elige su nombre y lo protege con un PIN.
  function groupPeople(doc) {
    return doc.participants.map(function (p) { return { id: p.id, name: p.name, claimed: !!p.pin || !!p.seen, linked: !p.pin && !!p.seen }; });
  }
  function asGuest(doc, action, d) {
    if (action === 'joinInfo') {
      const r = info(doc);
      if (doc.mode === 'direct') r.people = groupPeople(doc);
      return { result: r, changed: false };
    }
    if (action === 'groupClaim' || action === 'groupUnlock' || action === 'groupReport') {
      if (doc.mode !== 'direct') fail('Acción no permitida', 403);
      const p = byId(doc, d.pid) || fail('Ese nombre ya no está en la lista', 404);
      if (action === 'groupClaim') {
        if (p.pin) fail('Este nombre ya tiene PIN. Ingrésalo para entrar.', 409);
        if (p.seen) fail('Este nombre ya entró con su link personal. Si eres tú, usa ese link.', 409);
        p.pin = newPin(d); p.claimedAt = Date.now();
        return { result: { token: doc.id + '.' + p.secret }, changed: true };
      }
      if (action === 'groupUnlock') {
        if (!p.pin) fail('Este nombre todavía no tiene PIN.', 409);
        if (!pinGate(doc, p, d.pinHash)) return { result: { wrong: true }, changed: true };
        return { result: { token: doc.id + '.' + p.secret }, changed: true };
      }
      if (!p.reported) p.reported = Date.now();
      return { result: { ok: true }, changed: true };
    }
    if (action === 'join') {
      if (doc.mode === 'direct') fail('Este sorteo no tiene inscripciones: pide tu link personal a quien organiza.');
      const p = addPerson(doc, d.name, d.phone);
      return { result: { token: doc.id + '.' + p.secret }, changed: true };
    }
    fail('Acción no permitida', 403);
  }

  function asPerson(doc, p, action, d) {
    // Crear PIN la primera vez no necesita PIN
    if (action === 'setPin' && !p.pin) {
      p.pin = newPin(d);
      return { result: meView(doc, p), changed: true };
    }
    const failsBefore = p.fails;
    if (!pinGate(doc, p, d.pinHash)) {
      return { result: { needPin: true, wrong: !!d.pinHash, name: doc.name, person: p.name }, changed: true };
    }
    const reset = failsBefore !== p.fails;
    switch (action) {
      case 'me': return { result: meView(doc, p), changed: reset };
      case 'canUpload': return { result: { ok: true }, changed: false };
      case 'setPin': p.pin = newPin(d); break;
      case 'savePrefs': {
        const f = d.prefs || {};
        p.prefs = { talla: clean(f.talla, 40), zapatos: clean(f.zapatos, 20), colores: clean(f.colores, 80), gustos: clean(f.gustos, 160), evitar: clean(f.evitar, 160) };
        break;
      }
      case 'saveWish': {
        const w = d.wish || {};
        const item = { id: '', title: clean(w.title, 80) || fail('Escribe qué te gustaría'), price: num(w.price, 0, 100000),
          link: link(w.link), photo: photo(w.photo, doc), note: clean(w.note, 140), top: !!w.top };
        const i = p.wishes.findIndex(function (x) { return x.id === w.id; });
        if (i >= 0) { item.id = p.wishes[i].id; p.wishes[i] = item; }
        else {
          if (p.wishes.length >= LIMITS.wishes) fail('Máximo ' + LIMITS.wishes + ' deseos. Quita uno para agregar otro.');
          item.id = rid(6); p.wishes.push(item);
        }
        if (item.top) p.wishes.forEach(function (x) { if (x.id !== item.id) x.top = false; });
        break;
      }
      case 'deleteWish': p.wishes = p.wishes.filter(function (x) { return x.id !== d.id; }); break;
      case 'markSeen': if (!doc.drawnAt) fail('Aún no hay sorteo'); p.seen = true; if (!p.seenAt) p.seenAt = Date.now(); break;
      case 'setBought': if (!doc.drawnAt) fail('Aún no hay sorteo'); p.bought = !!d.value; break;
      case 'ask': {
        if (!doc.drawnAt) fail('Aún no hay sorteo');
        const q = clean(d.q, LIMITS.text) || fail('Escribe tu pregunta');
        if (doc.messages.filter(function (m) { return m.from === p.id; }).length >= LIMITS.asks) fail('Llegaste al máximo de ' + LIMITS.asks + ' preguntas');
        doc.messages.push({ id: rid(8), from: p.id, to: doc.assign[p.id], q, a: '', at: Date.now() });
        break;
      }
      case 'answer': {
        const m = doc.messages.find(function (x) { return x.id === d.id && x.to === p.id; });
        if (!m) fail('Pregunta no encontrada', 404);
        m.a = clean(d.a, LIMITS.text) || fail('Escribe tu respuesta');
        break;
      }
      default: fail('Acción no permitida', 403);
    }
    return { result: meView(doc, p), changed: true };
  }

  return { config, LIMITS, setRandom, splitToken, createEvent, handle, rid, parseNames };
});
