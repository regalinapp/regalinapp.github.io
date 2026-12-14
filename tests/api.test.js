// Pruebas de punta a punta con el servidor local:  npm test
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'regalin-'));
const PORT = 3999;
const B = 'http://127.0.0.1:' + PORT;

async function call(body) {
  const r = await fetch(B + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const act = (token, action, payload) => call({ op: 'do', token, action, payload });
const upload = (token, data, pin) => call({ op: 'upload', token, data, pin });

(async () => {
  const srv = spawn('node', ['server.js'], { cwd: ROOT, env: Object.assign({}, process.env, { PORT, DATA_DIR: DATA }) });
  srv.stderr.on('data', d => process.stderr.write(d));
  await new Promise(r => srv.stdout.once('data', r));
  let ok = 0; const t = (cond, msg) => { assert.ok(cond, msg); ok++; console.log('  ✓ ' + msg); };
  try {
    // Página y cabeceras
    const page = await fetch(B + '/');
    const html = await page.text();
    t(page.status === 200 && html.includes('<main id="app">'), 'sirve la web');
    t(/script-src 'self'/.test(html) && html.includes('no-referrer'), 'CSP y no-referrer en la página');
    t((await (await fetch(B + '/config.js')).text()).includes("API_URL: '/api'"), 'config local apunta a /api');

    // Crear
    const c = await call({ op: 'create', event: { name: 'Oficina <b>2026</b>', date: '2026-12-19', budget: 60, organizer: 'Rodolfo', plays: true } });
    t(c.status === 200 && c.body.adminToken && c.body.myToken, 'crear sorteo devuelve link de organizador y de participante');
    const admin = c.body.adminToken;
    for (const n of ['Ana', 'Luis', 'Carla']) await act(admin, 'addParticipant', { name: n });
    let a = (await act(admin, 'admin')).body;
    const dup = await act(admin, 'addParticipant', { name: 'ana' });
    t(dup.status === 400, 'no permite nombres repetidos');
    const join = await act(a.joinToken, 'join', { name: 'Diego', phone: '987654321' });
    t(join.status === 200 && join.body.token, 'unirse con el link de invitación');
    a = (await act(admin, 'admin')).body;
    t(a.count === 5 && a.participants.length === 5, '5 participantes');
    const id = n => a.participants.find(p => p.name === n).id;
    const tok = n => a.participants.find(p => p.name === n).token;
    await act(admin, 'addExclusion', { a: id('Luis'), b: id('Carla') });

    // Participante no puede usar acciones de admin
    t((await act(tok('Ana'), 'draw')).status === 403, 'un participante no puede sortear');
    t((await act('abcdefgh.zzzzzzzzzzzzzzzzzzzz', 'me')).status === 404, 'link inventado da 404');

    // PIN
    t((await act(tok('Ana'), 'setPin', { newPin: '12a4' })).status === 400, 'rechaza PIN que no son 4 números');
    await act(tok('Ana'), 'setPin', { newPin: '4321' });
    t((await act(tok('Ana'), 'me')).body.needPin === true, 'con PIN, el link solo no basta');
    t((await act(tok('Ana'), 'me', { pin: '4321' })).body.me.name === 'Ana', 'con PIN correcto entra');
    for (let i = 0; i < 5; i++) await act(tok('Ana'), 'me', { pin: '0000' });
    t((await act(tok('Ana'), 'me', { pin: '4321' })).status === 429, 'tras 5 intentos fallidos se bloquea');
    await act(admin, 'resetPin', { id: id('Ana') });
    t(!(await act(tok('Ana'), 'me')).body.needPin, 'el organizador puede borrar un PIN olvidado');

    // Foto + deseo
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
    const up = await upload(tok('Luis'), 'data:image/jpeg;base64,' + jpg.toString('base64'));
    t(up.status === 200 && new RegExp('^' + a.id + '/[a-z0-9]{16}\\.jpg$').test(up.body.key), 'sube foto y devuelve su clave');
    const img = await fetch(B + '/uploads/' + up.body.key);
    t(img.status === 200 && img.headers.get('content-type') === 'image/jpeg', 'sirve la foto');
    const fake = await upload(tok('Luis'), 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>'.repeat(10)).toString('base64'));
    t(fake.status === 400, 'rechaza archivos que no son imagen');
    const w = await act(tok('Luis'), 'saveWish', { wish: { title: 'Audífonos', price: 50, link: 'https://tienda.pe/x', photo: up.body.key, top: true } });
    t((await act(tok('Luis'), 'saveWish', { wish: { title: 'X', photo: 'zzzzzzzz/abcdefghijklmnop.jpg' } })).status === 400, 'rechaza fotos de otro sorteo');
    t(w.status === 200 && w.body.me.wishes.length === 1, 'guarda deseo con foto');
    t((await act(tok('Luis'), 'saveWish', { wish: { title: 'X', link: 'javascript:alert(1)' } })).status === 400, 'rechaza links que no son https');
    t((await act(tok('Luis'), 'saveWish', { wish: { title: 'X', photo: 'https://evil.com/a.jpg' } })).status === 400, 'rechaza fotos externas');

    // Sorteo
    const d = await act(admin, 'draw');
    t(d.status === 200 && d.body.drawn, 'sorteo hecho');
    t(!('assign' in d.body) && !JSON.stringify(d.body).includes('giftee'), 'el organizador no recibe las parejas');
    const row = JSON.parse(fs.readFileSync(path.join(DATA, 'events', a.id + '.json'), 'utf8'));
    const doc = row.doc;
    const ids = Object.keys(doc.assign);
    t(ids.length === 5 && ids.every(k => doc.assign[k] !== k), 'nadie se saca a sí mismo');
    let cur = ids[0], steps = 0; do { cur = doc.assign[cur]; steps++; } while (cur !== ids[0] && steps < 10);
    t(steps === 5, 'forma un solo círculo de 5');
    t(doc.assign[id('Luis')] !== id('Carla') && doc.assign[id('Carla')] !== id('Luis'), 'respeta la regla Luis ↔ Carla');

    // Pregunta anónima
    const giverOfLuis = ids.find(k => doc.assign[k] === id('Luis'));
    const giverTok = a.participants.find(p => p.id === giverOfLuis).token;
    const me = (await act(giverTok, 'me', { pin: '' })).body;
    t(me.giftee.name === 'Luis' && me.giftee.wishes[0].title === 'Audífonos', 'quien regala ve la lista con foto de su amigo');
    await act(giverTok, 'ask', { q: '¿Talla de polo?' });
    const luis = (await act(tok('Luis'), 'me')).body;
    t(luis.inbox.length === 1 && !('from' in luis.inbox[0]) && !JSON.stringify(luis).includes(giverOfLuis), 'Luis recibe la pregunta sin saber de quién');
    await act(tok('Luis'), 'answer', { id: luis.inbox[0].id, a: 'L' });
    t((await act(giverTok, 'me')).body.asked[0].a === 'L', 'la respuesta le llega a quien preguntó');
    t((await act(tok('Ana'), 'answer', { id: luis.inbox[0].id, a: 'hack' })).status === 404, 'nadie más puede responder esa pregunta');

    // Unirse tras sorteo
    t((await act(a.joinToken, 'join', { name: 'Tarde' })).status === 400, 'no se puede unir después del sorteo');

    // Muchas personas uniéndose a la vez: nadie se pierde (control de versiones)
    const c2 = await call({ op: 'create', event: { name: 'Carrera' } });
    const a2 = (await act(c2.body.adminToken, 'admin')).body;
    const names = Array.from({ length: 25 }, (_, i) => 'Persona ' + i);
    const res = await Promise.all(names.map(n => act(a2.joinToken, 'join', { name: n })));
    const a2b = (await act(c2.body.adminToken, 'admin')).body;
    t(res.every(r => r.status === 200) && a2b.count === 25, '25 personas se unen al mismo tiempo y no se pierde ninguna');
    await act(res[0].body.token, 'setPin', { newPin: '2580' });
    const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'events', a2.id + '.json'), 'utf8')).doc.participants.find(p => p.pin);
    t(/^[0-9a-f]{64}$/.test(saved.pin), 'el PIN se guarda como huella HMAC, nunca en claro');

    // Sorteo directo (lista de nombres, sin inscripción)
    const dc = await call({ op: 'create', event: { name: 'Gym', mode: 'direct', budget: 40, names: '1. Ana\n2. Beto\n3. Caro\n- Dani\n• Eli\n\nFito' } });
    t(dc.status === 200 && !dc.body.myToken, 'sorteo directo: se crea sin participante organizador');
    let da = (await act(dc.body.adminToken, 'admin')).body;
    t(da.mode === 'direct' && da.drawn && da.count === 6, 'sorteo directo: 6 nombres y sorteo hecho al instante');
    t(da.participants.map(p => p.name).join(',') === 'Ana,Beto,Caro,Dani,Eli,Fito', 'quita números y viñetas de la lista pegada');
    t(!JSON.stringify(da).includes('giftee') && !('assign' in da), 'el organizador del sorteo directo tampoco ve las parejas');
    t((await act(da.joinToken, 'join', { name: 'Intruso' })).status === 400, 'sorteo directo: nadie puede inscribirse por su cuenta');
    const views = await Promise.all(da.participants.map(p => act(p.token, 'me')));
    t(new Set(views.map(v => v.body.giftee.name)).size === 6 && views.every((v, i) => v.body.giftee.name !== da.participants[i].name), 'cada link muestra a una persona distinta y nunca a sí mismo');
    const seen1 = (await act(da.participants[0].token, 'markSeen')).body.me.seenAt;
    await new Promise(r => setTimeout(r, 20));
    const seen2 = (await act(da.participants[0].token, 'markSeen')).body.me.seenAt;
    t(seen1 && seen1 === seen2, 'guarda la hora de la primera vez que se abrió el link');
    await act(dc.body.adminToken, 'resetDraw');
    await act(dc.body.adminToken, 'addParticipants', { names: 'Gaby\nHugo' });
    da = (await act(dc.body.adminToken, 'admin')).body;
    t(da.count === 8 && !da.drawn, 'corregir la lista: agrega varios nombres de una vez');
    t((await act(dc.body.adminToken, 'draw')).body.drawn && !!(await act(da.participants[0].token, 'me')).body.giftee, 'vuelve a sortear y los links ya enviados siguen sirviendo');
    t((await call({ op: 'create', event: { name: 'x', mode: 'direct', names: 'Ana\nBeto' } })).status === 400, 'el sorteo directo pide al menos 3 nombres');

    // Link de grupo: cada uno elige su nombre y crea su PIN
    const gc = await call({ op: 'create', event: { name: 'Grupo', mode: 'direct', names: 'Ana\nBeto\nCaro\nDani\nEli' } });
    const gAdmin = gc.body.adminToken;
    let ga = (await act(gAdmin, 'admin')).body;
    const gJoin = ga.joinToken;
    const gi = (await act(gJoin, 'joinInfo')).body;
    const gTxt = JSON.stringify(gi);
    t(gi.people.length === 5 && !gTxt.includes('secret') && !gTxt.includes('giftee') && gi.people.every(x => !x.claimed), 'link de grupo: muestra solo los nombres, sin links ni resultados');
    const [gA, gB, gC] = gi.people.map(x => x.id);
    const grp = (action, pid, pin) => call({ op: 'group', token: gJoin, action, pid, pin });
    const cA = await grp('claim', gA, '1234');
    t(cA.status === 200 && cA.body.token && (await act(cA.body.token, 'me', { pin: '1234' })).body.giftee, 'elegir nombre + crear PIN abre su resultado');
    t(!!(await act(cA.body.token, 'me')).body.needPin, 'su link pide el PIN para volver a verlo');
    t((await grp('claim', gA, '9999')).status === 409, 'nadie puede crear otro PIN sobre un nombre ya elegido');
    t((await act(gJoin, 'joinInfo')).body.people.find(x => x.id === gA).claimed, 'el nombre elegido aparece como "con PIN" para los demás');
    t(!!(await grp('unlock', gA, '0000')).body.wrong, 'PIN incorrecto no entra');
    t((await grp('unlock', gA, '1234')).body.token === cA.body.token, 'con su PIN vuelve a entrar desde otro celular');
    t((await grp('claim', gA, '12')).status === 400 && (await grp('claim', 'zz', '1234')).status === 404, 'valida PIN de 4 números y nombre existente');
    t((await call({ op: 'group', token: gJoin.split('.')[0] + '.malcodigo00', action: 'claim', pid: gB, pin: '1234' })).status === 404, 'un link de grupo falso no sirve');
    t((await call({ op: 'group', token: da.joinToken.replace(/^[^.]+/, c.body.adminToken.split('.')[0]), action: 'claim', pid: gB, pin: '1234' })).status === 404, 'el link de grupo no sirve con otro sorteo');
    for (let i = 0; i < 5; i++) await grp('unlock', gB === gA ? gC : gA, '000' + i);
    t((await grp('unlock', gA, '1234')).status === 429, 'tras 5 PIN incorrectos se bloquea un rato');
    t((await grp('report', gB)).body.ok, 'el dueño de un nombre puede avisar que no creó ese PIN');
    ga = (await act(gAdmin, 'admin')).body;
    t(ga.participants.find(x => x.id === gB).reported && ga.participants.find(x => x.id === gA).hasPin, 'el organizador ve el aviso y quién ya tiene PIN');
    const cC = await grp('claim', gC, '5555');
    const before = (await act(cC.body.token, 'me', { pin: '5555' })).body.giftee.name;
    await act(cC.body.token, 'markSeen', { pin: '5555' });
    const rr = await act(gAdmin, 'reassign', { id: gC });
    const after = (await act(cC.body.token, 'me', { pin: '5555' })).body;
    t(rr.status === 200 && after.giftee.name !== before && !after.me.seen, 'cambiarle el resultado: le toca otra persona y debe volver a abrir');
    const gdoc = JSON.parse(fs.readFileSync(path.join(DATA, 'events', gAdmin.split('.')[0] + '.json'), 'utf8')).doc;
    const gas = gdoc.assign, gids = gdoc.participants.map(p => p.id);
    t(gids.every(id => gas[id] && gas[id] !== id) && new Set(gids.map(id => gas[id])).size === 5, 'tras el cambio todos siguen recibiendo uno y nadie se saca a sí mismo');
    await act(gAdmin, 'resetPin', { id: gC });
    const cC2 = await grp('claim', gC, '7777');
    t(cC2.status === 200 && (await act(cC2.body.token, 'me', { pin: '7777' })).body.giftee, 'borrar PIN deja que el verdadero dueño cree el suyo');
    t((await act(ga.participants.find(x => x.id === gB).token, 'markSeen')).status === 200 && (await grp('claim', gB, '4321')).status === 409, 'si ya abrió con su link personal, nadie puede reclamar su nombre');
    t((await act(gJoin, 'joinInfo')).body.people.find(x => x.id === gB).linked, 'ese nombre aparece como abierto con link personal');
    t((await call({ op: 'group', token: (await act(admin, 'admin')).body.joinToken, action: 'claim', pid: 'x', pin: '1234' })).status >= 400, 'el link de grupo no aplica a sorteos con listas de deseos');

    // Reiniciar todo después de una prueba
    const oldTokens = (await act(gAdmin, 'admin')).body.participants.map(p => p.token);
    const rs = await act(gAdmin, 'restart');
    const np = rs.body.participants;
    t(rs.status === 200 && rs.body.drawn && np.every(p => !p.hasPin && !p.seen && !p.reported), 'reiniciar: sin PIN, nadie visto, sorteo nuevo hecho');
    t((await act(oldTokens[0], 'me')).status === 404 && np.every((p, i) => p.token !== oldTokens[i]), 'reiniciar: los links de la prueba dejan de servir');
    t(rs.body.joinToken === gJoin && (await act(gJoin, 'joinInfo')).body.people.every(x => !x.claimed), 'reiniciar: el link del grupo sigue igual y todos los nombres quedan libres');
    const nc = await grp('claim', gA, '2222');
    t(nc.status === 200 && (await act(nc.body.token, 'me', { pin: '2222' })).body.giftee, 'tras reiniciar cada uno vuelve a crear su PIN');
    const rdoc = JSON.parse(fs.readFileSync(path.join(DATA, 'events', gAdmin.split('.')[0] + '.json'), 'utf8')).doc;
    t(rdoc.participants.every(p => rdoc.assign[p.id] && rdoc.assign[p.id] !== p.id) && new Set(Object.values(rdoc.assign)).size === 5, 'reiniciar: el sorteo nuevo es válido');
    t((await act(admin, 'restart')).status === 403, 'reiniciar todo solo existe en el sorteo directo');

    // Algoritmo, muchas veces
    const Core = require(ROOT + '/supabase/functions/_shared/core.js');
    let bad = 0;
    for (let i = 0; i < 3000; i++) {
      const r = Core.createEvent({ name: 'x' }); const dd = r.doc;
      for (let k = 0; k < 6; k++) Core.handle(dd, dd.adminSecret, 'addParticipant', { name: 'P' + k });
      const P = dd.participants.map(p => p.id);
      Core.handle(dd, dd.adminSecret, 'addExclusion', { a: P[0], b: P[1] });
      Core.handle(dd, dd.adminSecret, 'addExclusion', { a: P[2], b: P[3] });
      Core.handle(dd, dd.adminSecret, 'draw');
      let c2 = P[0], n2 = 0; do { c2 = dd.assign[c2]; n2++; } while (c2 !== P[0] && n2 < 10);
      if (n2 !== 6 || dd.assign[P[0]] === P[1] || dd.assign[P[1]] === P[0] || dd.assign[P[2]] === P[3] || dd.assign[P[3]] === P[2]) bad++;
    }
    t(bad === 0, '3000 sorteos con 2 parejas: todos válidos y en un solo círculo');
    const imp = Core.createEvent({ name: 'y' }).doc;
    ['A', 'B', 'C'].forEach(n => Core.handle(imp, imp.adminSecret, 'addParticipant', { name: n }));
    Core.handle(imp, imp.adminSecret, 'addExclusion', { a: imp.participants[0].id, b: imp.participants[1].id });
    let msg = ''; try { Core.handle(imp, imp.adminSecret, 'draw'); } catch (e) { msg = e.message; }
    t(/no hay combinación posible/.test(msg), 'avisa cuando las reglas hacen imposible el sorteo');

    console.log('\n' + ok + ' pruebas OK');
  } finally { srv.kill(); }
})().catch(e => { console.error('FALLÓ:', e.message); process.exit(1); });
