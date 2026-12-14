'use strict';
/* Regalín — interfaz. Con window.REGALIN_DEMO=true todo corre en el navegador (modo demo). */
{
  const CFG = window.REGALIN_CONFIG || {};
  // Sin Supabase configurado, la web publicada funciona como demo (guarda solo en el navegador)
  const NOT_CONFIGURED = !CFG.API_URL || CFG.API_URL.indexOf('TU-PROYECTO') >= 0;
  const DEMO = !!window.REGALIN_DEMO || NOT_CONFIGURED;
  const app = document.getElementById('app');
  const demoBar = document.getElementById('demo');
  const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => 'S/ ' + Number(n || 0).toLocaleString('es-PE');
  const safeUrl = u => (/^https:\/\//i.test(u || '') ? u : '');
  // Fotos: una clave "<sorteo>/<nombre>.jpg" se convierte en URL; data:image solo para vista previa y demo.
  const safeImg = u => (/^data:image\//.test(u || '') ? u : /^[a-z0-9]{8}\/[a-z0-9]{16}\.(jpg|png|webp)$/.test(u || '') ? (CFG.PHOTO_BASE || '') + u : '');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* nada */ } }
  };
  const mine = () => store.get('regalin-mine', []);
  // Sorteo directo por link de grupo: el PIN y el link de cada persona no se guardan en el
  // celular (solo en memoria), por si el celular es prestado o compartido.
  const memPins = {};
  const evOf = t => String(t || '').split('.')[0];
  const isGroupEv = t => !!store.get('regalin-g-' + evOf(t), 0);
  function markGroupEv(id) {
    if (!store.get('regalin-g-' + id, 0)) store.set('regalin-g-' + id, 1);
    const l = mine(), keep = l.filter(m => !(m.kind === 'me' && evOf(m.token) === id));
    if (keep.length !== l.length) store.set('regalin-mine', keep);
    try { Object.keys(localStorage).forEach(k => { if (k.indexOf('regalin-pin-' + id + '.') === 0) localStorage.removeItem(k); }); } catch (e) { /* nada */ }
  }
  function remember(token, kind, name) {
    if (kind === 'me' && isGroupEv(token)) return;
    const l = mine().filter(m => m.token !== token);
    l.unshift({ token, kind, name, at: Date.now() });
    store.set('regalin-mine', l.slice(0, 20));
  }
  const pinFor = t => memPins[t] || (isGroupEv(t) ? '' : store.get('regalin-pin-' + t, ''));
  function setPinFor(t, p) {
    if (isGroupEv(t)) { if (p) memPins[t] = p; else delete memPins[t]; return; }
    if (p) store.set('regalin-pin-' + t, p); else store.del('regalin-pin-' + t);
  }

  // ---------- Backend: Supabase / servidor local, o demo en el navegador ----------
  const API = DEMO ? demoApi() : realApi();

  function realApi() {
    async function post(body) {
      if (!CFG.API_URL || CFG.API_URL.indexOf('TU-PROYECTO') >= 0) throw new Error('Falta configurar API_URL en config.js');
      let r;
      try { r = await fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
      catch (e) { throw new Error('Sin conexión. Revisa tu internet.'); }
      const j = await r.json().catch(() => ({ error: 'Error de conexión' }));
      if (!r.ok) throw new Error(j.error || 'Algo salió mal');
      return j;
    }
    return {
      create: ev => post({ op: 'create', event: ev }),
      do: (token, action, payload) => post({ op: 'do', token, action, payload: payload || {} }),
      upload: (token, pin, data) => post({ op: 'upload', token, pin, data }).then(r => r.key),
      group: (token, action, pid, pin) => post({ op: 'group', token, action, pid, pin })
    };
  }

  // La demo usa la misma capa de API que Supabase, pero guarda en este navegador.
  function demoApi() {
    Core.config.allowDataPhotos = true;
    let db = null;
    const KEY = 'regalin-demo-db2';
    const load = () => db || (db = store.get(KEY, {}));
    const save = () => store.set(KEY, db);
    const copy = o => JSON.parse(JSON.stringify(o));
    const local = {
      async get(id) { const r = load()[id]; return r ? copy(r) : null; },
      async put(doc, version) {
        const cur = load()[doc.id];
        if (version == null ? cur : (!cur || cur.version !== version)) return false;
        db[doc.id] = { doc: copy(doc), version: (version || 0) + 1 }; save(); return true;
      },
      async putPhoto() { /* en la demo la foto va dentro del deseo */ }
    };
    const api = RegalinApi.create({ store: local, secret: 'demo' });
    async function call(body) { await sleep(120); const out = await api.handle(body, 'demo'); if (out.status !== 200) throw new Error(out.body.error); return out.body; }
    return {
      db() { const o = {}, all = load(); for (const k in all) o[k] = all[k].doc; return o; },
      reset() { db = {}; save(); },
      put(doc) { load()[doc.id] = { doc: copy(doc), version: 1 }; save(); },
      create: ev => call({ op: 'create', event: ev }),
      do: (token, action, payload) => call({ op: 'do', token, action, payload: payload || {} }),
      async upload(token, pin, data) { await call({ op: 'do', token, action: 'canUpload', payload: { pin } }); return data; },
      group: (token, action, pid, pin) => call({ op: 'group', token, action, pid, pin })
    };
  }

  // ---------- Estado y navegación ----------
  const S = { view: 'home', token: null, data: null, tab: 'amigo', busy: false, edit: null, photo: '', skipPin: false, opening: false, justSeen: false, focus: null, lastEv: null, pick: null, reported: false };
  // Rutas con # (funcionan en cualquier hosting de páginas fijas, y el código secreto nunca viaja al servidor web)
  const ROUTES = { admin: 'organizar', me: 'p', join: 'unirse' };

  function go(view, token, fresh) {
    Object.assign(S, { view, token: token || null, data: null, tab: 'amigo', edit: null, photo: '', skipPin: false, fresh: !!fresh, pick: null, reported: false });
    if (!DEMO) {
      const h = view === 'home' ? '' : '#/' + ROUTES[view] + '/' + token;
      if (location.hash !== h) history.pushState(null, '', h || location.pathname + location.search);
    }
    window.scrollTo(0, 0);
    load();
  }
  function fromHash() {
    const m = /^#\/(organizar|p|unirse)\/([a-z0-9]{8}\.[a-z0-9]{10,20})$/.exec(location.hash);
    if (m) { S.view = { organizar: 'admin', p: 'me', unirse: 'join' }[m[1]]; S.token = m[2]; }
    else { S.view = 'home'; S.token = null; }
    S.data = null;
  }
  const linkFor = (view, token) => (DEMO ? 'https://tudominio.com/' : location.origin + location.pathname) + '#/' + ROUTES[view] + '/' + token;

  async function load() {
    render();
    try {
      if (S.view === 'admin') S.data = await API.do(S.token, 'admin');
      else if (S.view === 'me') { S.data = await API.do(S.token, 'me', { pin: pinFor(S.token) }); if (S.data.needPin && pinFor(S.token)) setPinFor(S.token, ''); }
      else if (S.view === 'join') S.data = await API.do(S.token, 'joinInfo');
      else S.data = {};
      if (S.view === 'admin') remember(S.token, 'admin', S.data.name);
      if (S.view === 'me' && !S.data.needPin) remember(S.token, 'me', S.data.name);
    } catch (e) { S.data = { error: e.message }; }
    render();
  }

  async function meDo(action, payload) {
    const r = await API.do(S.token, action, Object.assign({ pin: pinFor(S.token) }, payload || {}));
    if (r.needPin) { setPinFor(S.token, ''); S.data = r; render(); throw new Error('Ingresa tu PIN'); }
    return r;
  }

  // ---------- Dibujos ----------
  function giftSVG(cls) {
    return `<svg class="gift ${cls || ''}" viewBox="0 0 240 240" aria-hidden="true">
      <ellipse cx="120" cy="224" rx="92" ry="10" fill="#000" opacity=".13"/>
      <g><rect x="40" y="112" width="160" height="108" rx="8" fill="#d62839"/>
      <path d="M150 112h50v100a8 8 0 0 1-8 8h-42z" fill="#8f1424" opacity=".45"/>
      <rect x="107" y="112" width="26" height="108" fill="#f2b705"/><rect x="107" y="112" width="7" height="108" fill="#fff" opacity=".35"/>
      <path d="M197 128c18 14 20 30 12 44" stroke="#5a3b10" stroke-width="2" fill="none" opacity=".5"/>
      <g transform="rotate(16 210 186)"><rect x="190" y="170" width="44" height="30" rx="5" fill="#fff8ec"/><circle cx="197" cy="185" r="3" fill="#5a3b10" opacity=".35"/><path d="M206 181h20M206 189h14" stroke="#d62839" stroke-width="3" stroke-linecap="round"/></g></g>
      <g class="lid"><rect x="30" y="86" width="180" height="34" rx="8" fill="#e8475a"/>
      <rect x="30" y="110" width="180" height="10" rx="4" fill="#8f1424" opacity=".35"/>
      <rect x="105" y="86" width="30" height="34" fill="#f2b705"/><rect x="105" y="86" width="8" height="34" fill="#fff" opacity=".35"/>
      <path d="M120 86c-14-32-56-40-58-16-2 18 36 18 58 16z" fill="#f2b705"/><path d="M120 86c14-32 56-40 58-16 2 18-36 18-58 16z" fill="#f2b705"/>
      <path d="M118 84c-14-20-38-24-42-12M122 84c14-20 38-24 42-12" fill="none" stroke="#b98400" stroke-width="3" opacity=".55"/>
      <circle cx="120" cy="84" r="10" fill="#d99e00"/></g></svg>`;
  }
  const ICON = {
    camera: '<rect x="3" y="7" width="18" height="13" rx="3"/><circle cx="12" cy="13.5" r="3.5"/><path d="M8.5 7l1.5-3h4l1.5 3"/>',
    chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/><path d="M9 10h.01M12 10h.01M15 10h.01"/>',
    shuffle: '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'
  };
  const icon = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

  // ---------- Fechas ----------
  function parseDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function daysTo(s) { const d = parseDay(s); if (!d) return null; const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((d - t) / 86400000); }
  const fmtDay = s => { const d = parseDay(s); return d ? d.toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short' }) : ''; };
  const fmtTime = ts => new Date(ts).toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function localDate(plusDays) { const d = new Date(); d.setDate(d.getDate() + plusDays); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  // ---------- Vistas ----------
  function render() {
    renderDemoBar();
    let html;
    if (S.view === 'home') html = vHome();
    else if (!S.data) html = '<div class="wrap"><p class="loading">Cargando…</p></div>';
    else if (S.data.error) html = vError(S.data.error);
    else if (S.view === 'admin') html = vAdmin(S.data);
    else if (S.view === 'join') html = vJoin(S.data);
    else html = S.data.needPin ? vPin(S.data) : vMe(S.data);
    app.innerHTML = html;
    setDrop();
    if (S.focus) { const el = document.getElementById(S.focus); if (el) el.focus(); S.focus = null; }
  }

  function vError(msg) {
    return `<div class="wrap"><section class="card center"><div class="pic-s">${giftSVG('')}</div><h2 style="justify-content:center">No pudimos abrir este link</h2><p class="hint">${esc(msg)}</p><button class="btn" data-act="home">Ir al inicio</button></section></div>`;
  }

  function vTag(d, kicker) {
    const n = daysTo(d.date);
    const when = n == null ? '' : n > 1 ? 'Faltan ' + n + ' días' : n === 1 ? 'Es mañana' : n === 0 ? '¡Es hoy!' : 'Ya pasó';
    const sample = DEMO && d.id === store.get('regalin-sample', '') ? '<p class="sample">Grupo de ejemplo con datos inventados.</p>' : '';
    return `<section class="tag"><span class="hole" aria-hidden="true"></span>
      <p class="tag-k">${esc(kicker)}</p><h1>${esc(d.name)}</h1>
      <div class="meta">${d.date ? `<span class="chip">${esc(fmtDay(d.date))}</span>` : ''}${when ? `<span class="chip">${when}</span>` : ''}${d.budget ? `<span class="chip">Hasta ${money(d.budget)}</span>` : ''}</div>
      ${d.message ? `<p class="msg">${esc(d.message)}</p>` : ''}</section>${sample}`;
  }

  // ---------- Guardar mis links (WhatsApp, correo o copiar) ----------
  function linksText(items) {
    const lines = items.map(m => '• ' + m.name + (m.kind === 'admin' ? ' (organizo)' : ' (mi lista y mi amigo secreto)') + ':\n' + linkFor(m.kind, m.token));
    return 'Mis accesos de Regalín. Guárdalos y no los compartas: son personales.\n\n' + lines.join('\n\n');
  }
  function saveBtns(items) {
    const text = linksText(items);
    const wa = 'https://wa.me/?text=' + encodeURIComponent(text);
    const mail = 'mailto:?subject=' + encodeURIComponent('Mis sorteos de Regalín') + '&body=' + encodeURIComponent(text);
    return `<div class="btns"><a class="btn green" href="${esc(wa)}" target="_blank" rel="noopener noreferrer" data-act="saved">Enviarme por WhatsApp</a>
      <a class="btn ghost" href="${esc(mail)}" data-act="saved">Enviarme por correo</a>
      <button class="btn ghost" data-act="copy" data-text="${esc(text)}">Copiar</button></div>`;
  }
  function saveBox(items, title, hint, strong) {
    return `<section class="card savebox${strong ? ' strong' : ''}"><h2>${title}</h2><p class="hint">${hint}</p>${saveBtns(items)}</section>`;
  }
  const WA_HINT = 'En WhatsApp elige tu propio chat ("Tú") para que te quede guardado.';
  function eventLinks(d, adminToken) {
    const items = [];
    if (adminToken) items.push({ kind: 'admin', token: adminToken, name: d.name });
    mine().forEach(m => { if (m.kind === 'me' && m.token.indexOf(d.id + '.') === 0) items.push({ kind: 'me', token: m.token, name: d.name }); });
    return items;
  }

  const feat = (k, t, p) => `<div class="feat">${icon(k)}<b>${t}</b><p>${p}</p></div>`;

  function vHome() {
    const list = mine();
    return `<section class="hero"><div class="hero-in">
        <div><h1>Amigo secreto sin papelitos</h1>
        <p>Sorteo justo, listas de deseos con fotos y preguntas anónimas. Nadie sabe quién le tocó a quién, ni siquiera quien organiza.</p></div>
        <div class="hero-pic">${giftSVG('')}</div></div></section>
      <div class="wrap lift">
        <form class="card" data-form="create" data-mode="full">
          <h2>Crea tu sorteo</h2>
          <div class="seg" role="radiogroup" aria-label="Tipo de sorteo">
            <label><input type="radio" name="mode" value="full" checked><span><b>Con listas de deseos</b><small>Cada uno se anota con un link, sube fotos y pregunta anónimo</small></span></label>
            <label><input type="radio" name="mode" value="direct"><span><b>Sorteo directo</b><small>Pegas la lista de nombres y cada uno recibe su link personal</small></span></label>
          </div>
          <label for="c-name">Nombre del sorteo</label>
          <input id="c-name" name="name" maxlength="60" required placeholder="Amigo secreto de la oficina">
          <div class="row2">
            <div><label for="c-date">Fecha del intercambio</label><input id="c-date" name="date" type="date" min="${localDate(0)}"></div>
            <div><label for="c-budget">Presupuesto (S/)</label><input id="c-budget" name="budget" type="number" min="0" step="5" inputmode="numeric" placeholder="50"></div>
          </div>
          <div class="only-full">
            <label for="c-org">Tu nombre</label>
            <input id="c-org" name="organizer" maxlength="40" required placeholder="Como te conocen en el grupo">
            <label class="check"><input type="checkbox" name="plays" checked> Yo también participo</label>
          </div>
          <div class="only-direct">
            <label for="c-names">Participantes <span class="opt">un nombre por línea</span></label>
            <textarea id="c-names" name="names" rows="8" placeholder="Ana Torres&#10;Luis Pérez&#10;Carla Ruiz&#10;Diego Soto"></textarea>
            <p class="hint" id="c-count" style="margin:6px 0 0">Pega la lista tal cual: los números y viñetas se quitan solos. Si tú también participas, inclúyete.</p>
          </div>
          <label for="c-msg">Mensaje para el grupo <span class="opt">opcional</span></label>
          <textarea id="c-msg" name="message" maxlength="280" rows="2" placeholder="Intercambio en la cena de fin de año"></textarea>
          <button class="btn big"><span class="only-full">Crear sorteo</span><span class="only-direct">Crear y sortear</span></button>
        </form>
        ${DEMO ? '<button class="btn ghost wide" data-act="seed">Probar con un grupo de ejemplo</button>' : ''}
        ${list.length ? `<section class="card"><h2>Tus sorteos <span class="count">${list.length}</span></h2><ul class="list">${list.map(m => `<li><button class="linkrow" data-act="open" data-kind="${m.kind}" data-token="${esc(m.token)}"><span>${esc(m.name)}</span><span class="chip">${m.kind === 'admin' ? 'Organizas' : 'Participas'}</span></button></li>`).join('')}</ul>
          <p class="hint" style="margin:12px 0 0">Esta lista vive solo en este celular. Envíate todos tus links para no perderlos si cambias de teléfono. ${WA_HINT}</p>${saveBtns(list)}</section>` : ''}
        <section class="feats">
          ${feat('camera', 'Deseos con fotos', 'Cada uno sube fotos de lo que quiere, con precio y link de la tienda.')}
          ${feat('chat', 'Preguntas anónimas', 'Pregúntale su talla a tu amigo secreto sin delatarte.')}
          ${feat('shuffle', 'Sorteo con reglas', 'Las parejas no se tocan y nadie se saca a sí mismo.')}
          ${feat('lock', 'PIN personal', 'Solo tú ves a quién le regalas. Quien organiza tampoco.')}
        </section>
      </div>`;
  }

  const chip = (ok, t) => `<span class="chip${ok ? ' ok' : ''}">${t}</span>`;
  function waPhone(p) { let n = String(p || '').replace(/\D/g, ''); if (/^9\d{8}$/.test(n)) n = '51' + n; return n; }

  function personRow(d, p) {
    const url = linkFor('me', p.token);
    const wa = 'https://wa.me/' + waPhone(p.phone) + '?text=' + encodeURIComponent(`Hola ${p.name}, este es tu link personal para el amigo secreto "${d.name}". Ahí armas tu lista de deseos y ves a quién le regalas: ${url}`);
    return `<li class="person"><div><b>${esc(p.name)}</b>${p.organizer ? ' <span class="chip">Organiza</span>' : ''}
        <div class="chips">${d.mode === 'direct' ? '' : chip(p.wishes > 0, p.wishes ? p.wishes + (p.wishes > 1 ? ' deseos' : ' deseo') : 'Sin lista')}${d.drawn ? chip(p.seen, p.seen ? 'Vio a su amigo' : 'No abre su regalo') + chip(p.bought, p.bought ? 'Ya compró' : 'Sin comprar') : ''}${p.hasPin ? chip(true, 'Con PIN') : ''}</div></div>
      <div class="pacts">
        ${DEMO ? `<button class="mini" data-act="open" data-kind="me" data-token="${esc(p.token)}">Ver su pantalla</button>` : ''}
        <button class="mini" data-act="copy" data-text="${esc(url)}">Copiar link</button>
        <a class="mini" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
        ${p.hasPin ? `<button class="mini" data-act="resetPin" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Borrar PIN</button>` : ''}
        ${!d.drawn ? `<button class="mini danger" data-act="rmP" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Quitar</button>` : ''}
      </div></li>`;
  }

  function meter(label, v, n) {
    const pct = n ? Math.round(v / n * 100) : 0;
    return `<div class="meter"><div class="mrow"><span>${label}</span><b>${v} de ${n}</b></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
  }

  function vAdmin(d) {
    const ps = d.participants, n = ps.length;
    const nameOf = id => (ps.find(p => p.id === id) || {}).name || '—';
    const myTok = (mine().find(m => m.kind === 'me' && m.token.indexOf(d.id + '.') === 0) || {}).token;
    const joinUrl = linkFor('join', d.joinToken);
    const waJoin = 'https://wa.me/?text=' + encodeURIComponent(`Únete a nuestro amigo secreto "${d.name}" y arma tu lista de deseos aquí: ${joinUrl}`);
    const save = items => S.fresh
      ? saveBox(items, 'Guarda tu acceso de organizador', 'Con este link administras el sorteo. Si cambias de celular o borras el navegador, lo vas a necesitar. ' + WA_HINT, true) : '';
    const saveEnd = items => S.fresh ? '' : saveBox(items, 'Tu acceso', 'Envíate tus links de este sorteo para no perderlos. ' + WA_HINT);
    const myItems = eventLinks(d, S.token);
    const goMine = myTok ? `<button class="btn ghost wide" data-act="open" data-kind="me" data-token="${esc(myTok)}">Ir a mi lista y mi amigo secreto</button>` : '';
    const people = n ? `<ul class="people">${ps.map(p => personRow(d, p)).join('')}</ul>` : '<p class="empty">Aún no hay nadie. Comparte el link o agrégalos aquí.</p>';
    const isDirect = d.mode === 'direct';
    if (isDirect && d.drawn) return vDirectAdmin(d, save(myItems), saveEnd(myItems));

    if (d.drawn) {
      const c = k => ps.filter(p => (k === 'w' ? p.wishes > 0 : p[k])).length;
      return `<div class="wrap">${vTag(d, 'Organizas')}${save(myItems)}${goMine}
        <section class="card"><h2>Sorteo hecho</h2>
          <p class="hint">Nadie puede ver las parejas, ni tú. Se hizo el ${esc(fmtTime(d.drawnAt))}</p>
          ${meter('Abrieron su regalo', c('seen'), n)}${meter('Ya compraron', c('bought'), n)}${meter('Armaron su lista', c('w'), n)}
        </section>
        <section class="card"><h2>Participantes <span class="count">${n}</span></h2><p class="hint">Si alguien perdió su link, reenvíaselo desde aquí.</p>${people}</section>
        <section class="card"><h2>¿Algo salió mal?</h2><p class="hint">Rehacer el sorteo borra las parejas y las preguntas. Las listas de deseos se quedan.</p>
          <button class="btn ghost danger" data-act="reset">Rehacer sorteo</button></section>${saveEnd(myItems)}</div>`;
    }

    const opts = sel => ps.map((p, i) => `<option value="${esc(p.id)}"${i === sel ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    const addForm = isDirect
      ? `<form data-form="addMany" style="margin-bottom:12px"><label for="a-names" style="margin-top:0">Agregar nombres <span class="opt">uno por línea</span></label><textarea id="a-names" name="names" rows="3" required></textarea><div class="btns"><button class="btn">Agregar</button></div></form>`
      : `<form class="addrow" data-form="addP"><input id="a-name" name="name" maxlength="40" placeholder="Nombre" required aria-label="Nombre"><input name="phone" inputmode="tel" placeholder="Celular (opcional)" aria-label="Celular"><button class="btn">Agregar</button></form>`;
    return `<div class="wrap">${vTag(d, isDirect ? 'Organizas un sorteo directo' : 'Organizas')}${save(myItems)}${isDirect ? '' : goMine}
      ${isDirect ? '<section class="card"><h2>Corrige la lista</h2><p class="hint">Agrega o quita personas y luego vuelve a sortear. Los links que ya enviaste siguen sirviendo.</p></section>' : ''}
      <section class="card"${isDirect ? ' hidden' : ''}><h2>Invita al grupo</h2>
        <p class="hint">Comparte este link en el grupo de WhatsApp. Cada uno se anota con su nombre y arma su lista.</p>
        <div class="copybox"><code>${esc(joinUrl)}</code></div>
        <div class="btns"><button class="btn" data-act="copy" data-text="${esc(joinUrl)}">Copiar link</button><a class="btn green" href="${esc(waJoin)}" target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>${DEMO ? `<button class="btn ghost" data-act="open" data-kind="join" data-token="${esc(d.joinToken)}">Ver cómo se ve</button>` : ''}</div>
      </section>
      <section class="card"><h2>Participantes <span class="count">${n}</span></h2>
        ${addForm}
        ${people}
      </section>
      <section class="card"><h2>Reglas</h2>
        <p class="hint">Personas que no deben regalarse entre sí, como parejas o hermanos.</p>
        ${n >= 2 ? `<form class="addrow" data-form="addX"><select name="a" aria-label="Primera persona">${opts(0)}</select><select name="b" aria-label="Segunda persona">${opts(1)}</select><button class="btn ghost">No se tocan</button></form>` : '<p class="empty">Agrega al menos 2 personas para crear reglas.</p>'}
        ${d.exclusions.length ? `<ul class="rules">${d.exclusions.map((x, i) => `<li><span>${esc(nameOf(x[0]))} y ${esc(nameOf(x[1]))}</span><button class="x" data-act="rmX" data-i="${i}">Quitar</button></li>`).join('')}</ul>` : ''}
      </section>
      <section class="card"><h2>Sortear</h2>
        <p class="hint">${n < 3 ? `Faltan ${3 - n} ${3 - n > 1 ? 'personas' : 'persona'} para poder sortear.` : 'Cuando estén todos, sortea. Cada uno verá a quién le regala en su propio link.'}</p>
        <button class="btn big" data-act="draw"${n < 3 ? ' disabled' : ''}>Sortear ahora</button>
      </section>${saveEnd(myItems)}</div>`;
  }

  // ---------- Sorteo directo: panel para enviar los links ----------
  const sentKey = id => 'regalin-sent-' + id;
  function markSent(pid) {
    if (!S.data || !S.data.id) return;
    const l = store.get(sentKey(S.data.id), []);
    if (l.indexOf(pid) < 0) { l.push(pid); store.set(sentKey(S.data.id), l); }
  }
  function directMsg(d, p) {
    return `Hola ${p.name} 🎁 Este es tu link personal del amigo secreto "${d.name}"${d.budget ? ' (regalo de hasta S/ ' + d.budget + ')' : ''}. Ábrelo para ver a quién le regalas. Es solo para ti, no lo compartas: ${linkFor('me', p.token)}`;
  }
  function vDirectAdmin(d, saveTop, saveEnd) {
    const ps = d.participants, n = ps.length;
    const sent = new Set(store.get(sentKey(d.id), []));
    const sentN = ps.filter(p => sent.has(p.id)).length;
    const seenN = ps.filter(p => p.seen).length, boughtN = ps.filter(p => p.bought).length;
    const rows = ps.map(p => {
      const msg = directMsg(d, p);
      const wa = 'https://wa.me/?text=' + encodeURIComponent(msg);
      const isSent = sent.has(p.id);
      return `<li class="person"><div><b>${esc(p.name)}</b>
          <div class="chips">${p.reported ? '<span class="chip warn">Avisó que alguien usó su nombre</span>' : ''}${p.hasPin ? chip(true, 'Con PIN') : ''}${p.wishes ? chip(true, 'Con deseo') : ''}${chip(p.seen, p.seen ? 'Ya lo vio' : 'Aún no lo abre')}${isSent ? chip(true, 'Link enviado') : ''}${p.bought ? chip(true, 'Ya compró') : ''}</div></div>
        <div class="pacts">
          ${DEMO ? `<button class="mini" data-act="open" data-kind="me" data-token="${esc(p.token)}">Ver su pantalla</button>` : ''}
          <a class="mini" href="${esc(wa)}" target="_blank" rel="noopener noreferrer" data-act="sent" data-id="${esc(p.id)}">Link personal</a>
          <button class="mini" data-act="copyOne" data-id="${esc(p.id)}" data-text="${esc(msg)}">Copiar mensaje</button>
          ${p.hasPin ? `<button class="mini" data-act="resetPin" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Borrar PIN</button>` : ''}
          <button class="mini${p.reported ? ' danger' : ''}" data-act="reassign" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Cambiarle el resultado</button>
        </div></li>`;
    }).join('');
    const groupUrl = linkFor('join', d.joinToken);
    const waGroup = 'https://wa.me/?text=' + encodeURIComponent(`🎁 Amigo secreto "${d.name}"${d.budget ? ' (regalo de hasta S/ ' + d.budget + ')' : ''}. Entra aquí, toca tu nombre y crea tu PIN de 4 números para ver a quién le regalas y escribir lo que te gustaría recibir: ${groupUrl}`);
    const pinN = ps.filter(p => p.hasPin).length, reports = ps.filter(p => p.reported);
    return `<div class="wrap">${vTag(d, 'Organizas un sorteo directo')}${saveTop}
      ${reports.length ? `<section class="card alert"><h2>${reports.length === 1 ? '1 persona avisó' : reports.length + ' personas avisaron'} que alguien usó su nombre</h2>
        <p class="hint">${reports.map(p => esc(p.name)).join(', ')}. Toca <b>Borrar PIN</b> para que cree el suyo, y <b>Cambiarle el resultado</b> para que lo que vio el otro ya no sirva.</p></section>` : ''}
      <section class="card"><h2>Link para el grupo</h2>
        <p class="hint">Mándalo al grupo de WhatsApp. Cada uno toca su nombre y crea un PIN de 4 números, así nadie más puede ver su resultado. Si alguien toca un nombre ajeno, el dueño lo encontrará bloqueado y te avisará desde ahí mismo.</p>
        <div class="copybox"><code>${esc(groupUrl)}</code></div>
        <div class="btns"><button class="btn" data-act="copy" data-text="${esc(groupUrl)}">Copiar link</button><a class="btn green" href="${esc(waGroup)}" target="_blank" rel="noopener noreferrer">Enviar al grupo por WhatsApp</a>${DEMO ? `<button class="btn ghost" data-act="open" data-kind="join" data-token="${esc(d.joinToken)}">Ver cómo se ve</button>` : ''}</div>
      </section>
      <section class="card"><h2>Participantes <span class="count">${n}</span></h2>
        <p class="hint">El sorteo ya está hecho y tú no ves las parejas. Si alguien no puede usar el link del grupo, envíale su <b>link personal</b>.</p>
        ${meter('Eligieron su nombre y crearon PIN', pinN, n)}${meter('Ya vieron a quién le regalan', seenN, n)}${meter('Escribieron su deseo', ps.filter(p => p.wishes > 0).length, n)}${boughtN ? meter('Ya compraron', boughtN, n) : ''}
        <ul class="people">${rows}</ul>
      </section>
      <section class="card"><h2>¿Falta alguien o hay un error?</h2>
        <p class="hint">Para agregar o quitar personas hay que volver a sortear. Los links ya enviados siguen sirviendo, pero a cada uno le puede tocar otra persona, así que avisa al grupo.</p>
        <button class="btn ghost danger" data-act="reset">Corregir la lista y volver a sortear</button></section>
      <section class="card"><h2>¿Hicieron una prueba?</h2>
        <p class="hint">Reinicia para empezar de cero: se borran los PIN, quién ya vio y las parejas, y se vuelve a sortear. El link del grupo sigue siendo el mismo; los links personales cambian.</p>
        <button class="btn ghost danger" data-act="restart">Reiniciar todo y volver a sortear</button></section>${saveEnd}</div>`;
  }

  function vGroup(d) {
    const people = d.people || [];
    markGroupEv(d.id);
    const tag = vTag(d, 'Amigo secreto');
    if (!d.drawn) return `<div class="wrap">${tag}<section class="card center"><div class="pic-s">${giftSVG('')}</div><h2 style="justify-content:center">El sorteo se está corrigiendo</h2><p class="hint">Quien organiza está ajustando la lista. Vuelve a abrir este link en un rato.</p></section></div>`;
    const p = S.pick ? people.find(x => x.id === S.pick) : null;
    if (!p) {
      return `<div class="wrap">${tag}
        <section class="card"><h2>¿Quién eres?</h2>
          <p class="hint">Toca tu nombre. La primera vez creas un PIN de 4 números para que nadie más pueda ver a quién le regalas. Adentro también puedes escribir lo que te gustaría recibir.</p>
          ${people.length > 8 ? '<input id="g-search" type="search" placeholder="Busca tu nombre" aria-label="Busca tu nombre" autocomplete="off" style="margin-top:6px">' : ''}
          <ul class="names">${people.map(x => `<li data-n="${esc(x.name.toLowerCase())}"><button class="namebtn" data-act="pick" data-id="${esc(x.id)}"><span>${esc(x.name)}</span>${x.claimed ? '<span class="chip">Con PIN</span>' : ''}</button></li>`).join('')}</ul>
        </section></div>`;
    }
    const back = `<button type="button" class="btn ghost" data-act="unpick">No soy ${esc(p.name)}</button>`;
    if (S.reported) {
      return `<div class="wrap">${tag}<section class="card center"><h2 style="justify-content:center">Le avisamos a quien organiza</h2>
        <p class="hint">Va a borrar ese PIN y cambiarte el resultado para que lo que vio la otra persona ya no sirva. Cuando te avise, vuelve a este link, toca tu nombre y crea tu PIN.</p>
        <div class="btns" style="justify-content:center"><button class="btn ghost" data-act="unpick">Volver a la lista</button></div></section></div>`;
    }
    if (p.linked) {
      return `<div class="wrap">${tag}<section class="card"><h2>Hola, ${esc(p.name)}</h2>
        <p class="hint">Este nombre ya abrió su resultado con el link personal que mandó quien organiza. Si fuiste tú, sigue usando ese link.</p>
        <div class="btns">${back}</div></section>
        <section class="card"><h2>¿Tú no lo abriste?</h2><p class="hint">Avísale a quien organiza con este botón y lo arregla.</p>
        <button class="btn ghost danger" data-act="report">Yo no lo abrí</button></section></div>`;
    }
    if (!p.claimed) {
      return `<div class="wrap">${tag}<form class="card" data-form="gClaim"><h2>Hola, ${esc(p.name)}</h2>
        <p class="hint">Crea un PIN de 4 números. Lo vas a necesitar si vuelves a entrar. No se lo digas a nadie.</p>
        <div class="row2"><div><label for="g-pin">Tu PIN</label><input id="g-pin" name="pin" class="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required style="margin:0"></div>
        <div><label for="g-pin2">Repítelo</label><input id="g-pin2" name="pin2" class="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required style="margin:0"></div></div>
        <p class="hint" style="margin-top:12px">Si no eres ${esc(p.name)}, vuelve atrás: su nombre quedaría bloqueado y se va a notar.</p>
        <div class="btns"><button class="btn">Crear PIN y ver mi amigo secreto</button>${back}</div></form></div>`;
    }
    return `<div class="wrap">${tag}<form class="card" data-form="gUnlock"><h2>Hola, ${esc(p.name)}</h2>
        <p class="hint">Este nombre ya tiene PIN. Escríbelo para entrar.</p>
        <input id="g-pin" name="pin" class="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required aria-label="PIN">
        <div class="btns" style="justify-content:center"><button class="btn">Entrar</button>${back}</div></form>
      <section class="card"><h2>¿Tú no creaste este PIN?</h2><p class="hint">Entonces alguien tocó tu nombre antes que tú. Avísale a quien organiza con este botón y lo arregla.</p>
        <button class="btn ghost danger" data-act="report">Yo no creé este PIN</button></section></div>`;
  }

  function vJoin(d) {
    if (d.mode === 'direct') return vGroup(d);
    if (d.drawn) return `<div class="wrap">${vTag(d, 'Te invitaron')}<section class="card"><h2>El sorteo ya se hizo</h2><p class="hint">Pídele a quien organiza que te agregue y rehaga el sorteo.</p></section></div>`;
    return `<div class="wrap">${vTag(d, 'Te invitaron')}
      <form class="card" data-form="join"><h2>Anótate</h2>
        <p class="hint">${d.count ? `Ya ${d.count > 1 ? 'hay ' + d.count + ' personas' : 'hay 1 persona'} en el sorteo.` : 'Sé el primero en anotarte.'} Escribe tu nombre como te conocen en el grupo.</p>
        <label for="j-name">Tu nombre</label><input id="j-name" name="name" maxlength="40" required autocomplete="given-name">
        <label for="j-phone">Celular <span class="opt">opcional</span></label><input id="j-phone" name="phone" inputmode="tel" autocomplete="tel">
        <button class="btn big">Entrar al sorteo</button>
      </form></div>`;
  }

  function vPin(d) {
    return `<div class="wrap"><section class="card pinbox">${icon('lock')}<h2 style="justify-content:center">Hola, ${esc(d.person)}</h2>
      <p class="hint">Escribe tu PIN de 4 números para entrar a <b>${esc(d.name)}</b>.</p>
      <form data-form="pin"><input id="pin" name="pin" class="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required aria-label="PIN">
      ${d.wrong ? '<p class="err" style="color:var(--red);font-weight:700;margin-top:10px">PIN incorrecto. Tras 5 intentos se bloquea 15 minutos.</p>' : ''}
      <button class="btn big">Entrar</button></form>
      <p class="hint" style="margin-top:14px">¿Lo olvidaste? Pídele a quien organiza que borre tu PIN.</p></section></div>`;
  }

  function wishCard(w, own) {
    const img = safeImg(w.photo);
    return `<article class="wish${w.top ? ' top' : ''}">
      <div class="ph">${img ? `<img src="${esc(img)}" alt="${esc(w.title)}" loading="lazy">` : icon('image')}${w.top ? `<span class="badge">${own ? 'Lo que más quiero' : 'Lo que más quiere'}</span>` : ''}</div>
      <div class="wb"><h3>${esc(w.title)}</h3>${w.price ? `<p class="price">${money(w.price)} aprox.</p>` : ''}${w.note ? `<p class="note">${esc(w.note)}</p>` : ''}
      ${safeUrl(w.link) ? `<a class="buy" href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">Ver dónde comprar</a>` : ''}
      ${own ? `<div class="wacts"><button class="mini" data-act="editW" data-id="${esc(w.id)}">Editar</button><button class="mini danger" data-act="delW" data-id="${esc(w.id)}">Quitar</button></div>` : ''}</div></article>`;
  }
  const sortTop = l => l.slice().sort((a, b) => (b.top ? 1 : 0) - (a.top ? 1 : 0));

  function prefsBlock(p, title) {
    const rows = [['Talla de ropa', p.talla], ['Talla de zapatos', p.zapatos], ['Colores', p.colores], ['Le gusta', p.gustos], ['Mejor no regalarle', p.evitar]].filter(x => x[1]);
    if (!rows.length) return '';
    return `<section class="card"><h2>${title}</h2><dl class="prefs">${rows.map(x => `<div><dt>${x[0]}</dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl></section>`;
  }

  const msgItem = m => `<li class="msg"><p class="q">${esc(m.q)}</p>${m.a ? `<p class="a">${esc(m.a)}</p>` : '<p class="wait">Esperando respuesta</p>'}</li>`;

  // Sorteo directo: cada persona escribe qué le gustaría recibir (hasta 3 ideas, foto opcional)
  function directWish(d) {
    const me = d.me, max = 3, w = S.edit;
    const list = me.wishes.length ? `<div class="wishes">${me.wishes.map(x => wishCard(x, true)).join('')}</div>` : '';
    const form = me.wishes.length >= max && !(w && w.id) ? '' : `<form data-form="wish" style="margin-top:${me.wishes.length ? 14 : 0}px">
        ${me.wishes.length && !w ? '<h3 style="margin:0 0 6px">Agregar otra idea</h3>' : ''}
        <label for="w-title">${w ? 'Edita tu deseo' : '¿Qué te gustaría que te regalen?'}</label>
        <input id="w-title" name="title" maxlength="80" required value="${esc(w ? w.title : '')}" placeholder="Ej: un tomatodo, audífonos, un perfume">
        <label for="w-note">Detalle <span class="opt">opcional</span></label>
        <input id="w-note" name="note" maxlength="140" value="${esc(w ? w.note : '')}" placeholder="Talla, color, marca o tienda">
        <p class="hint" style="margin:10px 0 6px">Foto <span class="opt">opcional</span></p>
        <label class="drop" for="w-file"></label>
        <input id="w-file" type="file" accept="image/*" class="sr" data-act="file">
        <div class="btns" style="margin-top:0"><button type="button" class="mini" data-act="noPhoto" id="w-nophoto" hidden>Quitar foto</button></div>
        <div class="btns"><button class="btn">Guardar mi deseo</button>${w ? '<button type="button" class="btn ghost" data-act="cancelW">Cancelar</button>' : ''}</div></form>`;
    return `<section class="card"><h2>Mi deseo${me.wishes.length ? ` <span class="count">${me.wishes.length} de ${max}</span>` : ''}</h2>
      <p class="hint">Solo lo ve la persona que te tiene que regalar. Puedes poner hasta ${max} ideas y cambiarlas cuando quieras.</p>
      ${list}${form}</section>`;
  }

  function vDirectMe(d) {
    const me = d.me, g = d.giftee;
    let body;
    if (!d.drawn || !g) {
      body = `<section class="card center"><div class="pic-s">${giftSVG('')}</div><h2 style="justify-content:center">El sorteo se está corrigiendo</h2><p class="hint">Quien organiza está ajustando la lista. Vuelve a abrir este link en un rato.</p></section>`;
    } else if (!me.seen) {
      body = `<section class="card center"><button class="giftbtn" data-act="reveal" aria-label="Abrir el regalo y ver a quién le regalas">${giftSVG('')}</button>
        <h2 style="justify-content:center">Toca el regalo</h2><p class="hint">Descubre a quién le regalas. Fíjate que nadie esté mirando tu pantalla.</p></section>`;
    } else {
      body = `<section class="card giftee${S.justSeen ? ' pop' : ''}"><p class="k">Le regalas a</p><p class="who">${esc(g.name)}</p>
        ${d.budget ? `<p class="hint">Presupuesto: hasta ${money(d.budget)}</p>` : ''}
        <label class="check"><input type="checkbox" data-act="bought"${me.bought ? ' checked' : ''}> Ya compré su regalo</label>
        ${me.seenAt ? `<p class="hint" style="font-size:14px;margin:0">Este link se abrió por primera vez el ${esc(fmtTime(me.seenAt))}; si no fuiste tú, avísale a quien organiza.</p>` : ''}</section>
      <section class="card"><h2>Lo que le gustaría recibir</h2>${g.wishes.length ? `<div class="wishes">${sortTop(g.wishes).map(w => wishCard(w, false)).join('')}</div>` :
        `<p class="empty">${esc(g.name)} todavía no escribe su deseo. Vuelve a entrar más tarde para verlo${isGroupEv(S.token) ? ': link del grupo, tu nombre y tu PIN' : ''}.</p>`}</section>`;
    }
    if (d.drawn) body += directWish(d);
    const after = isGroupEv(S.token)
      ? `<section class="card"><h2>Para volver a verlo</h2><p class="hint" style="margin:0">Abre el link del grupo, toca tu nombre y pon tu PIN. Este celular no guarda tu PIN, así que puedes usar uno prestado sin problema.</p></section>`
      : saveBox([{ kind: 'me', token: S.token, name: d.name }], 'Guarda tu link', 'Es tu acceso a este sorteo, por si quieres volver a verlo. ' + WA_HINT);
    return `<div class="wrap">${vTag(d, 'Hola, ' + me.name)}${body}${after}</div>`;
  }

  function vMe(d) {
    if (d.mode === 'direct') return vDirectMe(d);
    const me = d.me;
    const pending = d.inbox.filter(m => !m.a).length;
    const tab = (k, t, badge) => `<button role="tab" aria-selected="${S.tab === k}" data-act="tab" data-tab="${k}">${t}${badge ? `<span class="dot">${badge}</span>` : ''}</button>`;
    const pinOffer = !me.hasPin && !S.skipPin ? `<form class="card pinoffer" data-form="setPin"><b>Protege tu sorteo con un PIN</b>
        <p class="hint" style="margin:4px 0 0">Así nadie más, ni quien organiza, puede abrir tu link y ver a quién le regalas.</p>
        <div class="addrow"><input name="newPin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="4 números" aria-label="Nuevo PIN" required autocomplete="off"><button class="btn">Guardar PIN</button><button type="button" class="btn ghost" data-act="skipPin">Ahora no</button></div></form>` : '';
    const body = S.tab === 'amigo' ? tabAmigo(d) : S.tab === 'lista' ? tabLista(d) : tabChat(d);
    const items = [{ kind: 'me', token: S.token, name: d.name }];
    const saveTop = S.fresh ? saveBox(items, 'Guarda tu link personal', 'Es tu única llave para entrar a este sorteo. ' + WA_HINT, true) : '';
    const saveEnd = S.fresh ? '' : saveBox(items, 'Tu acceso', 'Envíate tu link para entrar desde otro celular. ' + WA_HINT);
    return `<div class="wrap">${vTag(d, 'Hola, ' + me.name)}${saveTop}${pinOffer}
      <nav class="tabs" role="tablist">${tab('amigo', 'Mi amigo secreto')}${tab('lista', 'Mi lista')}${tab('chat', 'Mensajes', pending)}</nav>
      ${body}${saveEnd}</div>`;
  }

  function tabAmigo(d) {
    if (!d.drawn) return `<section class="card center"><div class="pic-s">${giftSVG('')}</div><h2 style="justify-content:center">Todavía no se hace el sorteo</h2>
      <p class="hint">Mientras, arma tu lista con fotos para que tu amigo secreto acierte.</p><button class="btn" data-act="tab" data-tab="lista">Armar mi lista</button></section>`;
    if (!d.me.seen) return `<section class="card center"><button class="giftbtn" data-act="reveal" aria-label="Abrir el regalo y ver a quién le regalas">${giftSVG('')}</button>
      <h2 style="justify-content:center">Toca el regalo</h2><p class="hint">Descubre a quién le regalas. Fíjate que nadie esté mirando tu pantalla.</p></section>`;
    const g = d.giftee;
    return `<section class="card giftee${S.justSeen ? ' pop' : ''}"><p class="k">Le regalas a</p><p class="who">${esc(g.name)}</p>
        ${d.budget ? `<p class="hint">Presupuesto: hasta ${money(d.budget)}</p>` : ''}
        <label class="check"><input type="checkbox" data-act="bought"${d.me.bought ? ' checked' : ''}> Ya compré su regalo</label></section>
      <section class="card"><h2>Su lista de deseos</h2>${g.wishes.length ? `<div class="wishes">${sortTop(g.wishes).map(w => wishCard(w, false)).join('')}</div>` : `<p class="empty">${esc(g.name)} aún no arma su lista. Pregúntale algo sin delatarte.</p>`}</section>
      ${prefsBlock(g.prefs, 'Sus datos')}
      <form class="card" data-form="ask"><h2>Pregunta anónima</h2><p class="hint">${esc(g.name)} verá tu pregunta, pero no sabrá que eres tú.</p>
        <textarea name="q" maxlength="300" rows="2" required placeholder="¿Qué talla de polo usas?" aria-label="Tu pregunta"></textarea>
        <div class="btns"><button class="btn">Enviar pregunta</button></div>
        ${d.asked.length ? `<ul class="msgs">${d.asked.map(msgItem).join('')}</ul>` : ''}</form>`;
  }

  function tabLista(d) {
    const me = d.me, p = me.prefs, max = Core.LIMITS.wishes, w = S.edit;
    const full = me.wishes.length >= max && !(w && w.id);
    const form = full ? `<section class="card"><h2>Agregar un deseo</h2><p class="empty">Ya tienes ${max} deseos. Quita uno para agregar otro.</p></section>` :
      `<form class="card" data-form="wish"><h2>${w ? 'Editar deseo' : 'Agregar un deseo'}</h2>
        <label class="drop" for="w-file"></label>
        <input id="w-file" type="file" accept="image/*" class="sr" data-act="file">
        <div class="btns" style="margin-top:0"><button type="button" class="mini" data-act="noPhoto" id="w-nophoto" hidden>Quitar foto</button></div>
        <label for="w-title">¿Qué te gustaría?</label><input id="w-title" name="title" maxlength="80" required value="${esc(w ? w.title : '')}" placeholder="Audífonos inalámbricos">
        <div class="row2"><div><label for="w-price">Precio aprox. (S/)</label><input id="w-price" name="price" type="number" min="0" inputmode="numeric" value="${w && w.price ? w.price : ''}"></div>
        <div><label for="w-link">Link de tienda <span class="opt">opcional</span></label><input id="w-link" name="link" type="url" inputmode="url" placeholder="https://" value="${esc(w ? w.link : '')}"></div></div>
        <label for="w-note">Detalle <span class="opt">opcional</span></label><input id="w-note" name="note" maxlength="140" value="${esc(w ? w.note : '')}" placeholder="Color negro, talla M">
        <label class="check"><input type="checkbox" name="top"${w && w.top ? ' checked' : ''}> Es lo que más quiero</label>
        <div class="btns"><button class="btn">Guardar deseo</button>${w ? '<button type="button" class="btn ghost" data-act="cancelW">Cancelar</button>' : ''}</div></form>`;
    return `<section class="card"><h2>Mi lista <span class="count">${me.wishes.length} de ${max}</span></h2>
        ${me.wishes.length ? `<div class="wishes">${sortTop(me.wishes).map(x => wishCard(x, true)).join('')}</div>` : '<p class="empty">Todavía no agregas deseos. Con fotos es más fácil que acierten.</p>'}</section>
      ${form}
      <form class="card" data-form="prefs"><h2>Mis datos</h2><p class="hint">Ayudan a tu amigo secreto si no encuentra nada de tu lista.</p>
        <div class="row2"><div><label for="p-talla">Talla de ropa</label><input id="p-talla" name="talla" maxlength="40" value="${esc(p.talla)}" placeholder="M"></div>
        <div><label for="p-zap">Talla de zapatos</label><input id="p-zap" name="zapatos" maxlength="20" value="${esc(p.zapatos)}" placeholder="40"></div></div>
        <label for="p-col">Colores favoritos</label><input id="p-col" name="colores" maxlength="80" value="${esc(p.colores)}" placeholder="Azul, negro">
        <label for="p-gus">Me gusta</label><input id="p-gus" name="gustos" maxlength="160" value="${esc(p.gustos)}" placeholder="Café, series, correr">
        <label for="p-evi">Mejor no me regalen</label><input id="p-evi" name="evitar" maxlength="160" value="${esc(p.evitar)}" placeholder="Perfumes, chocolates">
        <div class="btns"><button class="btn ghost">Guardar mis datos</button></div></form>`;
  }

  function tabChat(d) {
    const inbox = d.inbox.length ? `<ul class="msgs">${d.inbox.map(m => `<li class="msg"><p class="q">${esc(m.q)}</p>${m.a ? `<p class="a">${esc(m.a)}</p>` :
      `<form class="addrow" data-form="answer" data-id="${esc(m.id)}"><input name="a" maxlength="300" required placeholder="Tu respuesta" aria-label="Tu respuesta"><button class="btn">Responder</button></form>`}</li>`).join('')}</ul>` :
      `<p class="empty">${d.drawn ? 'Nadie te ha preguntado nada todavía.' : 'Cuando se haga el sorteo, tu amigo secreto podrá preguntarte cosas aquí.'}</p>`;
    let asked = '';
    if (d.drawn && d.me.seen) asked = `<section class="card"><h2>Tus preguntas a ${esc(d.giftee.name)}</h2>${d.asked.length ? `<ul class="msgs">${d.asked.map(msgItem).join('')}</ul>` : '<p class="empty">No le has preguntado nada. Hazlo desde “Mi amigo secreto”.</p>'}</section>`;
    return `<section class="card"><h2>Preguntas para ti</h2><p class="hint">Te las hace tu amigo secreto. No sabes quién es.</p>${inbox}</section>${asked}`;
  }

  // Vista previa de la foto sin redibujar (para no perder lo escrito)
  function setDrop() {
    const drop = app.querySelector('.drop');
    if (!drop) return;
    const img = safeImg(S.photo);
    drop.innerHTML = img ? `<img src="${esc(img)}" alt="Foto elegida">` : `<span>${icon('camera')}<b>Sube una foto</b><small>Del producto, una captura de la tienda o algo parecido</small></span>`;
    const nb = document.getElementById('w-nophoto');
    if (nb) nb.hidden = !img;
  }

  function compress(file, max, q) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type || 'image/')) return reject(new Error('Elige una imagen'));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', q));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer esa imagen. Prueba con otra.')); };
      img.src = url;
    });
  }

  // ---------- Diálogos ----------
  function toast(msg, bad) {
    const t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 350); }, bad ? 3600 : 2400);
  }
  function confirmBox(text, ok, danger) {
    return new Promise(resolve => {
      const o = document.createElement('div');
      o.className = 'overlay';
      o.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><p></p><div class="btns"><button class="btn${danger ? '' : ''}" data-r="1"></button><button class="btn ghost" data-r="0">Cancelar</button></div></div>`;
      o.querySelector('p').textContent = text;
      o.querySelector('[data-r="1"]').textContent = ok;
      const done = v => { o.remove(); document.removeEventListener('keydown', key); resolve(v); };
      const key = e => { if (e.key === 'Escape') done(false); };
      o.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); else if (e.target === o) done(false); });
      document.addEventListener('keydown', key);
      document.body.appendChild(o);
      o.querySelector('[data-r="1"]').focus();
    });
  }
  function copy(text) {
    const fallback = () => {
      const o = document.createElement('div');
      o.className = 'overlay';
      o.innerHTML = '<div class="sheet"><p>Copia este link</p><input readonly><div class="btns"><button class="btn">Listo</button></div></div>';
      const inp = o.querySelector('input'); inp.value = text;
      o.querySelector('button').onclick = () => o.remove();
      document.body.appendChild(o); inp.focus(); inp.select();
    };
    try { navigator.clipboard.writeText(text).then(() => toast('Copiado'), fallback); } catch (e) { fallback(); }
  }

  // ---------- Modo demo ----------
  const ART = {
    taza: '<rect x="58" y="72" width="76" height="82" rx="12" fill="#fff"/><rect x="58" y="72" width="22" height="82" rx="10" fill="#000" opacity=".07"/><path d="M134 92h10a18 18 0 0 1 0 36h-10" fill="none" stroke="#fff" stroke-width="10"/><path d="M82 46c-8 9 8 13 0 22M108 46c-8 9 8 13 0 22" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" opacity=".75"/>',
    audifonos: '<path d="M52 122v-22a48 48 0 0 1 96 0v22" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/><rect x="38" y="108" width="30" height="52" rx="12" fill="#fff"/><rect x="132" y="108" width="30" height="52" rx="12" fill="#fff"/><rect x="44" y="116" width="8" height="36" rx="4" fill="#000" opacity=".08"/>',
    libro: '<rect x="56" y="44" width="92" height="118" rx="6" fill="#fff"/><rect x="56" y="44" width="16" height="118" rx="4" fill="#000" opacity=".1"/><rect x="84" y="70" width="48" height="8" rx="4" fill="#000" opacity=".15"/><rect x="84" y="86" width="34" height="6" rx="3" fill="#000" opacity=".1"/>',
    planta: '<path d="M70 120h60l-8 42H78z" fill="#fff"/><path d="M100 120c-4-30-28-40-40-36 2 20 18 34 40 36zM100 120c4-34 26-48 42-42-2 22-20 38-42 42zM100 120c-4-26 0-48 4-62 6 18 4 42-4 62z" fill="#fff" opacity=".9"/>',
    zapatilla: '<path d="M40 150c0-14 6-28 14-36l24 10c10 4 24 4 34 0l12-6c14 18 36 22 40 30 2 6 0 10-6 10H48c-6 0-8-4-8-8z" fill="#fff"/><path d="M42 152h120" stroke="#000" stroke-opacity=".12" stroke-width="6"/><path d="M82 128l8-10M96 130l8-10" stroke="#000" stroke-opacity=".15" stroke-width="4" stroke-linecap="round"/>',
    perfume: '<rect x="84" y="50" width="32" height="22" rx="4" fill="#fff"/><rect x="62" y="74" width="76" height="86" rx="16" fill="#fff"/><rect x="74" y="96" width="52" height="30" rx="6" fill="#000" opacity=".08"/>',
    mochila: '<path d="M72 72a28 28 0 0 1 56 0" fill="none" stroke="#fff" stroke-width="9"/><rect x="58" y="70" width="84" height="94" rx="20" fill="#fff"/><rect x="72" y="112" width="56" height="34" rx="8" fill="#000" opacity=".08"/>'
  };
  const art = (k, bg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${bg}"/><ellipse cx="100" cy="168" rx="62" ry="8" fill="#000" opacity=".14"/>${ART[k]}</svg>`);

  function seedDemo() {
    const people = [
      ['Andrea', { talla: 'S', zapatos: '37', colores: 'Verde y beige', gustos: 'Café, plantas, leer de noche', evitar: 'Perfumes' },
        [['Taza térmica', 45, 'taza', '#0f5132', 'Que mantenga el café caliente', true], ['Suculenta con maceta', 30, 'planta', '#e07a5f', ''], ['Novela de misterio', 55, 'libro', '#3a6ea5', 'Algo de Agatha Christie']]],
      ['Luis', { talla: 'L', zapatos: '42', colores: 'Azul', gustos: 'Fútbol, música, correr', evitar: 'Ropa formal' },
        [['Medias para correr', 35, 'zapatilla', '#3a6ea5', 'Pack de 3, talla 41-43', true], ['Audífonos con cable', 50, 'audifonos', '#241a1b', 'Que sean deportivos']]],
      ['Carla', { talla: 'M', zapatos: '38', colores: 'Lila', gustos: 'Yoga, viajes, fotos', evitar: 'Tazas, ya tengo muchas' },
        [['Colonia cítrica', 60, 'perfume', '#6d597a', 'Fresca, para el día', true], ['Agenda 2027', 40, 'libro', '#d62839', 'Tapa dura']]],
      ['Jorge', { talla: 'XL', zapatos: '43', colores: 'Negro', gustos: 'Parrillas, cerveza artesanal', evitar: '' },
        [['Mochila para laptop', 60, 'mochila', '#241a1b', '15 pulgadas', true]]],
      ['Milagros', { talla: 'M', zapatos: '36', colores: 'Rojo y dorado', gustos: 'Repostería, gatos', evitar: 'Plantas' },
        [['Libro de recetas', 50, 'libro', '#f2b705', 'Postres peruanos', true], ['Taza con diseño de gato', 25, 'taza', '#e07a5f', '']]],
      ['Diego', { talla: 'M', zapatos: '41', colores: 'Verde', gustos: 'Videojuegos, anime', evitar: '' }, []]
    ];
    const r = Core.createEvent({ name: 'Amigo secreto de la oficina', date: localDate(14), budget: 60, message: 'Intercambio en la cena de fin de año. ¡Nadie revela nada antes!', organizer: 'Andrea', plays: true });
    const doc = r.doc;
    people.slice(1).forEach(x => Core.handle(doc, doc.adminSecret, 'addParticipant', { name: x[0] }));
    people.forEach((x, i) => {
      const p = doc.participants[i];
      Core.handle(doc, p.secret, 'savePrefs', { prefs: x[1] });
      x[2].forEach(w => Core.handle(doc, p.secret, 'saveWish', { wish: { title: w[0], price: w[1], photo: art(w[2], w[3]), note: w[4], top: !!w[5] } }));
    });
    Core.handle(doc, doc.adminSecret, 'addExclusion', { a: doc.participants[1].id, b: doc.participants[2].id });
    API.put(doc);
    store.set('regalin-sample', doc.id);
    remember(r.myToken, 'me', doc.name);
    remember(r.adminToken, 'admin', doc.name);
    toast('Grupo de ejemplo listo. Luis y Carla son pareja: no se tocan.');
    go('admin', r.adminToken);
  }

  function renderDemoBar() {
    if (!DEMO) return;
    const evId = S.token ? S.token.split('.')[0] : S.lastEv;
    const doc = evId ? API.db()[evId] : null;
    if (doc) S.lastEv = evId;
    let opts = '<option value="home|">Página de inicio</option>';
    if (doc) {
      opts += `<option value="admin|${doc.id}.${doc.adminSecret}">Quien organiza</option>` +
        doc.participants.map(p => `<option value="me|${doc.id}.${p.secret}">${esc(p.name)}</option>`).join('') +
        `<option value="join|${doc.id}.${doc.joinCode}">Link de invitación</option>`;
    }
    const cur = S.view + '|' + (S.token || '');
    demoBar.hidden = false;
    demoBar.innerHTML = `<span class="dlabel">Demo</span><label for="as" style="margin:0;font-size:14px">Ver como</label><select id="as">${opts}</select><button class="dreset" data-act="demoReset">Reiniciar</button>`;
    const sel = demoBar.querySelector('select');
    sel.value = cur;
    if (sel.value !== cur) sel.selectedIndex = 0;
  }

  // ---------- Eventos ----------
  async function onAct(b) {
    const a = b.dataset.act;
    switch (a) {
      case 'home': go('home'); break;
      case 'open': go(b.dataset.kind, b.dataset.token); break;
      case 'seed': seedDemo(); break;
      case 'copy': copy(b.dataset.text); if (b.closest('.savebox.strong')) { S.fresh = false; setTimeout(render, 900); } break;
      case 'saved': if (S.fresh) { S.fresh = false; setTimeout(render, 900); } break;
      case 'sent': markSent(b.dataset.id); setTimeout(render, 900); break;
      case 'copyOne': copy(b.dataset.text); markSent(b.dataset.id); render(); break;
      case 'tab': S.tab = b.dataset.tab; S.edit = null; S.photo = ''; render(); break;
      case 'skipPin': S.skipPin = true; render(); break;
      case 'rmP':
        if (await confirmBox('¿Quitar a ' + b.dataset.name + ' del sorteo?', 'Quitar')) { S.data = await API.do(S.token, 'removeParticipant', { id: b.dataset.id }); render(); }
        break;
      case 'pick': S.pick = b.dataset.id; S.reported = false; S.focus = 'g-pin'; render(); window.scrollTo(0, 0); break;
      case 'unpick': S.pick = null; S.reported = false; render(); break;
      case 'report':
        await API.group(S.token, 'report', S.pick); S.reported = true; render();
        break;
      case 'restart':
        if (await confirmBox('¿Reiniciar todo? Se borran los PIN de todos, quién ya vio su resultado y las parejas, y se sortea de nuevo. Todos tendrán que volver a entrar al link del grupo y crear su PIN.', 'Reiniciar todo')) {
          S.data = await API.do(S.token, 'restart'); store.del('regalin-sent-' + S.data.id);
          toast('Listo, sorteo nuevo. Manda otra vez el link del grupo.'); render(); window.scrollTo(0, 0);
        }
        break;
      case 'reassign':
        if (await confirmBox('¿Cambiarle el resultado a ' + b.dataset.name + '? Se intercambia con alguien que todavía no abrió el suyo, así lo que haya visto otra persona deja de ser cierto. ' + b.dataset.name + ' tendrá que volver a abrir su regalo.', 'Cambiar resultado')) {
          S.data = await API.do(S.token, 'reassign', { id: b.dataset.id }); toast('Listo. Avísale a ' + b.dataset.name + ' que vuelva a abrir su regalo.'); render();
        }
        break;
      case 'resetPin':
        if (await confirmBox('¿Borrar el PIN de ' + b.dataset.name + '? Hazlo solo si te lo pidió porque lo olvidó.', 'Borrar PIN')) { S.data = await API.do(S.token, 'resetPin', { id: b.dataset.id }); toast('PIN borrado. Que cree uno nuevo al entrar.'); render(); }
        break;
      case 'rmX': S.data = await API.do(S.token, 'removeExclusion', { index: +b.dataset.i }); render(); break;
      case 'draw':
        if (await confirmBox('¿Sortear entre ' + S.data.count + ' personas? Después ya no se puede sumar a nadie sin rehacer el sorteo.', 'Sortear')) {
          S.data = await API.do(S.token, 'draw'); toast('¡Sorteo hecho! Avisa al grupo que abran su link.'); render();
        }
        break;
      case 'reset':
        if (await confirmBox(S.data.mode === 'direct'
          ? 'Vas a poder agregar o quitar personas. Después tienes que tocar "Sortear ahora" otra vez, y a cada uno le puede tocar otra persona.'
          : 'Se borrarán las parejas y las preguntas. ¿Rehacer el sorteo?', S.data.mode === 'direct' ? 'Corregir la lista' : 'Rehacer')) { S.data = await API.do(S.token, 'resetDraw'); toast('Sorteo reiniciado'); render(); }
        break;
      case 'reveal': {
        if (S.opening) return;
        S.opening = true;
        const g = b.querySelector('.gift'); if (g) g.classList.add('open');
        try { await sleep(REDUCED ? 0 : 800); S.data = await meDo('markSeen'); S.justSeen = true; render(); S.justSeen = false; }
        finally { S.opening = false; }
        break;
      }
      case 'editW': {
        S.edit = S.data.me.wishes.find(w => w.id === b.dataset.id) || null; S.photo = S.edit ? S.edit.photo : '';
        render();
        const f = app.querySelector('[data-form=wish]'); if (f) f.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
        break;
      }
      case 'cancelW': S.edit = null; S.photo = ''; render(); break;
      case 'delW':
        if (await confirmBox('¿Quitar este deseo de tu lista?', 'Quitar')) { S.data = await meDo('deleteWish', { id: b.dataset.id }); render(); }
        break;
      case 'noPhoto': S.photo = ''; setDrop(); break;
      case 'demoReset':
        if (await confirmBox('Se borrarán todos los sorteos de la demo en este navegador.', 'Reiniciar')) {
          API.reset(); store.del('regalin-mine'); store.del('regalin-sample'); S.lastEv = null; go('home');
        }
        break;
    }
  }

  async function onSubmit(f) {
    const v = Object.fromEntries(new FormData(f));
    const kind = f.dataset.form;
    switch (kind) {
      case 'create': {
        const direct = v.mode === 'direct';
        const r = await API.create(direct
          ? { name: v.name, date: v.date, budget: v.budget, message: v.message, mode: 'direct', names: v.names }
          : { name: v.name, date: v.date, budget: v.budget, message: v.message, organizer: v.organizer, plays: !!v.plays });
        if (r.myToken) remember(r.myToken, 'me', v.name);
        remember(r.adminToken, 'admin', v.name);
        toast(direct ? '¡Sorteo hecho! Guarda tu link y luego manda el link del grupo.' : 'Sorteo creado. Guarda tu link y luego invita al grupo.');
        go('admin', r.adminToken, true);
        break;
      }
      case 'addP': S.data = await API.do(S.token, 'addParticipant', { name: v.name, phone: v.phone }); S.focus = 'a-name'; render(); break;
      case 'gClaim':
      case 'gUnlock': {
        if (kind === 'gClaim' && v.pin !== v.pin2) throw new Error('Los dos PIN no coinciden');
        const r = await API.group(S.token, kind === 'gClaim' ? 'claim' : 'unlock', S.pick, v.pin);
        if (r.wrong) { S.focus = 'g-pin'; render(); throw new Error('PIN incorrecto. Tras 5 intentos se bloquea 15 minutos.'); }
        setPinFor(r.token, v.pin);
        remember(r.token, 'me', S.data.name);
        go('me', r.token, true);
        break;
      }
      case 'addMany': S.data = await API.do(S.token, 'addParticipants', { names: v.names }); S.focus = 'a-names'; render(); break;
      case 'addX': S.data = await API.do(S.token, 'addExclusion', { a: v.a, b: v.b }); render(); break;
      case 'join': {
        const r = await API.do(S.token, 'join', { name: v.name, phone: v.phone });
        remember(r.token, 'me', S.data.name);
        go('me', r.token, true);
        toast('¡Listo! Ya estás en el sorteo.');
        break;
      }
      case 'pin': {
        setPinFor(S.token, v.pin);
        S.data = await API.do(S.token, 'me', { pin: v.pin });
        if (S.data.needPin) setPinFor(S.token, ''); else remember(S.token, 'me', S.data.name);
        render(); if (S.data.needPin) S.focus = 'pin';
        break;
      }
      case 'setPin': S.data = await API.do(S.token, 'setPin', { newPin: v.newPin, pin: pinFor(S.token) }); setPinFor(S.token, v.newPin); toast('PIN guardado. No lo compartas.'); render(); break;
      case 'wish': {
        let photo = S.photo || '';
        if (photo.indexOf('data:image/jpeg') === 0 && !DEMO) photo = await API.upload(S.token, pinFor(S.token), photo);
        S.data = await meDo('saveWish', { wish: { id: S.edit && S.edit.id, title: v.title, price: v.price, link: v.link, note: v.note, top: !!v.top, photo } });
        S.edit = null; S.photo = ''; toast(S.data.mode === 'direct' ? 'Listo, tu amigo secreto ya puede ver tu deseo' : 'Deseo guardado'); render();
        break;
      }
      case 'prefs': S.data = await meDo('savePrefs', { prefs: v }); toast('Datos guardados'); render(); break;
      case 'ask': S.data = await meDo('ask', { q: v.q }); toast('Pregunta enviada en secreto'); render(); break;
      case 'answer': S.data = await meDo('answer', { id: f.dataset.id, a: v.a }); toast('Respuesta enviada'); render(); break;
    }
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
    try { await onAct(b); } catch (err) { toast(err.message, true); }
  });
  app.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    if (S.busy) return;
    S.busy = true;
    const btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
    try { await onSubmit(f); } catch (err) { toast(err.message, true); } finally { S.busy = false; if (btn && btn.isConnected) btn.disabled = false; }
  });
  function syncMode(f) {
    const direct = f.dataset.mode === 'direct';
    const org = f.querySelector('#c-org'), names = f.querySelector('#c-names');
    if (org) org.required = !direct;
    if (names) names.required = direct;
  }
  app.addEventListener('input', e => {
    if (e.target.id === 'g-search') {
      const q = e.target.value.trim().toLowerCase();
      app.querySelectorAll('.names li').forEach(li => { li.hidden = !!q && li.dataset.n.indexOf(q) < 0; });
      return;
    }
    if (e.target.id !== 'c-names') return;
    const n = Core.parseNames ? Core.parseNames(e.target.value).length : 0;
    const c = document.getElementById('c-count');
    if (c) c.textContent = n + (n === 1 ? ' nombre' : ' nombres') + (n < 3 ? ' (mínimo 3)' : '') + '. Los números y viñetas se quitan solos.';
  });
  app.addEventListener('change', async e => {
    const t = e.target;
    if (t.name === 'mode' && t.form && t.form.dataset.form === 'create') { t.form.dataset.mode = t.value; syncMode(t.form); return; }
    if (t.dataset.act === 'file' && t.files && t.files[0]) {
      try { S.photo = await compress(t.files[0], DEMO ? 640 : 1000, DEMO ? 0.72 : 0.8); setDrop(); } catch (err) { toast(err.message, true); }
      t.value = '';
    }
    if (t.dataset.act === 'bought') {
      try { S.data = await meDo('setBought', { value: t.checked }); toast(t.checked ? '¡Bien! Regalo listo' : 'Marcado como pendiente'); render(); }
      catch (err) { toast(err.message, true); t.checked = !t.checked; }
    }
  });
  demoBar.addEventListener('change', e => {
    if (e.target.id !== 'as') return;
    const [view, token] = e.target.value.split('|');
    go(view, token);
  });
  window.addEventListener('popstate', () => { if (!DEMO) { fromHash(); load(); } });

  if (DEMO) document.getElementById('foot').textContent = NOT_CONFIGURED && !window.REGALIN_DEMO
    ? 'Modo demo hasta conectar Supabase: los datos se guardan solo en este navegador.'
    : 'Demo de Regalín: los datos se guardan solo en este navegador.';
  else fromHash();
  load();
}
