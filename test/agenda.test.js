// Agenda + Google, de punta a punta, contra un "Google falso" local (OAuth, Calendar y Gmail):
// conectar cuentas, alta/cambio/baja de turnos reflejados en Calendar, invitación a la profesional,
// cambio de calendario cuando la profesional conecta el suyo y recordatorios por Gmail (cron).
// Base aparte (centro_estetica_test_agenda): se crea con el seed y se borra al final. Solo MongoDB local.
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

// ---- Google falso ----
const G = { eventos: new Map(), borrados: new Map(), mails: [], revocados: [], seq: 0 };
const cuentaDeToken = (req) => /^Bearer at-(.+)$/.exec(req.headers.authorization || '')?.[1];
const fake = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c) => (cuerpo += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const json = (st, d) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(d === undefined ? '' : JSON.stringify(d)); };
    if (u.pathname === '/token') {
      const p = new URLSearchParams(cuerpo);
      if (p.get('grant_type') === 'authorization_code') {
        const email = p.get('code'); // en el test, el "code" es el email de la cuenta
        const idt = ['e30', Buffer.from(JSON.stringify({ email })).toString('base64url'), 'x'].join('.');
        return json(200, { access_token: `at-${email}`, refresh_token: `rt-${email}`, expires_in: 3600, id_token: idt,
          scope: 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send' });
      }
      return json(200, { access_token: `at-${p.get('refresh_token').slice(3)}`, expires_in: 3600 });
    }
    if (u.pathname === '/revoke') { G.revocados.push(u.searchParams.get('token')); return json(200, {}); }
    const cuenta = cuentaDeToken(req);
    if (!cuenta) return json(401, { error: { message: 'sin token' } });
    let m;
    if ((m = /^\/cal\/calendars\/primary\/events(?:\/([^/]+))?$/.exec(u.pathname))) {
      const id = m[1] && decodeURIComponent(m[1]);
      const clave = (x) => `${cuenta}/${x}`;
      if (req.method === 'POST') {
        const ev = { ...JSON.parse(cuerpo), cuenta, sendUpdates: u.searchParams.get('sendUpdates') };
        ev.id = ev.id || `ev${++G.seq}`;
        if (G.eventos.has(clave(ev.id)) || G.borrados.has(clave(ev.id))) return json(409, { error: { message: 'The requested identifier already exists.' } });
        G.eventos.set(clave(ev.id), ev);
        return json(200, ev);
      }
      if (req.method === 'PATCH' && G.borrados.has(clave(id))) { // Google deja "restaurar" un evento cancelado
        const ev = { ...G.borrados.get(clave(id)), ...JSON.parse(cuerpo) };
        G.borrados.delete(clave(id)); G.eventos.set(clave(id), ev);
        return json(200, ev);
      }
      const ev = G.eventos.get(clave(id));
      if (!ev) return json(404, { error: { message: 'Not Found' } });
      if (req.method === 'PATCH') { Object.assign(ev, JSON.parse(cuerpo), { sendUpdates: u.searchParams.get('sendUpdates') }); return json(200, ev); }
      if (req.method === 'DELETE') { G.eventos.delete(clave(id)); G.borrados.set(clave(id), ev); res.writeHead(204); return res.end(); }
    }
    if (u.pathname === '/gmail/users/me/messages/send') {
      const mime = Buffer.from(JSON.parse(cuerpo).raw, 'base64url').toString('utf8');
      const [cab, b64] = mime.split('\r\n\r\n');
      const asunto = /^Subject: (.*)$/m.exec(cab)[1].replace(/^=\?UTF-8\?B\?(.*)\?=$/, (x, b) => Buffer.from(b, 'base64').toString('utf8'));
      G.mails.push({ desde: cuenta, para: /^To: (.*)$/m.exec(cab)[1], asunto, html: Buffer.from(b64.replace(/\r\n/g, ''), 'base64').toString('utf8') });
      return json(200, { id: `m${G.mails.length}` });
    }
    json(404, { error: { message: `fake: ${req.method} ${u.pathname}` } });
  });
});

let server, base, cfg, listo, cerrar, salon;
const tokens = {};
async function api(method, path, body, quien = 'dueno', extra = {}) {
  const res = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', ...(tokens[quien] ? { Authorization: `Bearer ${tokens[quien]}` } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null), location: res.headers.get('location') };
}

before(async () => {
  await new Promise((ok) => fake.listen(0, ok));
  const g = `http://127.0.0.1:${fake.address().port}`;
  Object.assign(process.env, {
    MONGODB_DB: 'centro_estetica_test_agenda', GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'csec',
    GOOGLE_REDIRECT_URI: 'http://127.0.0.1/api/google/callback', GOOGLE_TOKEN_KEY: 'clave-de-prueba-larga',
    GOOGLE_AUTH_URL: `${g}/auth`, GOOGLE_TOKEN_URL: `${g}/token`, GOOGLE_REVOKE_URL: `${g}/revoke`,
    GOOGLE_CALENDAR_URL: `${g}/cal`, GOOGLE_GMAIL_URL: `${g}/gmail`,
    CRON_SECRET: 'secreto-cron', APP_URL: 'http://localhost:5173', CORS_ORIGINS: 'http://localhost:5173,https://localhost',
  });
  cfg = require('../src/config');
  ({ listo, cerrar } = require('../src/db'));
  const { cargarDemo, esLocal } = require('../db/seed');
  if (!esLocal(cfg.mongo.uri)) throw new Error('Los tests solo corren contra un MongoDB local');
  const { db } = await listo();
  await db.dropDatabase();
  await cerrar();
  salon = (await cargarDemo()).salon;
  server = require('../src/app').crearApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}${cfg.basePath}`;
  for (const [k, email] of [['dueno', 'dueno@demo.local'], ['empleada', 'empleada@demo.local']]) {
    tokens[k] = (await api('POST', '/auth/login', { email, password: 'Demo1234' }, null)).data.token;
  }
});

after(async () => {
  server?.close();
  fake.close();
  const { db } = await listo();
  await db.dropDatabase();
  await cerrar();
});

const NONCE = 'nonce-del-navegador-1234567890';
/** Pide la URL de Google y simula que el usuario acepta: Google llama al callback con el "code" (= email de la cuenta). */
async function autorizar(quien, email, volver = 'http://localhost:5173/') {
  const r = await api('POST', '/google/conectar', { volver, ...(volver.startsWith('https://localhost') ? {} : { nonce: NONCE }) }, quien);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const url = new URL(r.data.url);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.match(url.searchParams.get('scope'), /calendar\.events/);
  return api('GET', `/google/callback?code=${encodeURIComponent(email)}&state=${encodeURIComponent(url.searchParams.get('state'))}`, null, null);
}
/** Flujo web completo: callback → vuelve al front con el code → el front lo completa con su sesión y su nonce. */
async function conectar(quien, email) {
  const cb = await autorizar(quien, email);
  assert.equal(cb.status, 302);
  const q = new URLSearchParams(cb.location.split('?')[1]);
  assert.ok(q.get('google_code'), cb.location);
  return api('POST', '/google/completar', { code: q.get('google_code'), state: q.get('google_state'), nonce: NONCE }, quien);
}

let empleadaId, clienteId, tratId, turno;
const fechaAR = (ms) => new Date(ms).toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 10);
const manana = () => fechaAR(Date.now() + 24 * 3600e3);
/** El cron de hoy "ya corrió": los turnos de mañana desde las 18 h los cubre el de mañana; los de antes, salen en el momento. */
async function cronYaCorrioHoy() {
  const { db } = await listo();
  await db.collection('sistema').updateOne({ _id: 'cron_recordatorios' }, { $set: { ultima: `${fechaAR(Date.now())} 18:05:00` } }, { upsert: true });
}

test('estado inicial: Google configurado, sin cuentas', async () => {
  const r = await api('GET', '/google/estado');
  assert.equal(r.data.configurado, true);
  assert.equal(r.data.cuenta, null);
  assert.equal(r.data.salon, null);
});

test('el link de Google de una persona no lo puede completar otra (ni reutilizarse)', async () => {
  const cb = await autorizar('dueno', 'victima@gmail.com');
  const q = new URLSearchParams(cb.location.split('?')[1]);
  const body = { code: q.get('google_code'), state: q.get('google_state'), nonce: NONCE };
  assert.equal((await api('POST', '/google/completar', body, 'empleada')).status, 403, 'otro usuario');
  assert.equal((await api('POST', '/google/completar', { ...body, nonce: 'otro-navegador-0000000000' }, 'dueno')).status, 403, 'otro navegador');
  assert.equal((await api('POST', '/google/completar', body, 'dueno')).status, 200);
  assert.equal((await api('POST', '/google/completar', body, 'dueno')).status, 400, 'un solo uso');
  await api('DELETE', '/google/conexion', null, 'dueno');
});

test('la dueña conecta Google: queda como cuenta del salón y el token se guarda cifrado', async () => {
  const r = await conectar('dueno', 'gaby@gmail.com');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.email, 'gaby@gmail.com');
  const e = (await api('GET', '/google/estado')).data;
  assert.equal(e.cuenta.email, 'gaby@gmail.com');
  assert.equal(e.salon.email, 'gaby@gmail.com');
  assert.ok(!JSON.stringify(e).includes('rt-'), 'el refresh token no sale por la API');
  const { db } = await listo();
  const c = await db.collection('google_cuentas').findOne({ email: 'gaby@gmail.com' });
  assert.ok(c.refresh_cifrado && !c.refresh_cifrado.includes('rt-gaby'));
});

test('state adulterado, volver ajeno y app Android (exige el mail registrado)', async () => {
  const r = await api('GET', '/google/callback?code=x&state=abc.def', null, null);
  assert.equal(r.status, 302);
  assert.match(r.location, /google=error/);
  assert.equal((await api('POST', '/google/conectar', { volver: 'https://malicioso.com', nonce: NONCE }, 'empleada')).status, 400);
  // La empleada demo tiene un mail .local: desde la app no puede conectar
  assert.equal((await api('POST', '/google/conectar', { volver: 'https://localhost' }, 'empleada')).status, 400);
});

test('turno nuevo → evento en el calendario del salón con la profesional invitada', async () => {
  const us = (await api('GET', '/usuarios')).data;
  empleadaId = us.find((u) => u.email === 'empleada@demo.local').id;
  assert.equal((await api('PUT', `/usuarios/${empleadaId}`, { email: 'sol@gmail.com', color_agenda: '#3366aa' })).status, 200);
  await cronYaCorrioHoy();
  clienteId = (await api('POST', '/clientes', { nombre: 'Lucía', apellido: 'Pérez', email: 'lucia@gmail.com', telefono: '11 5555-0000' })).data.id;
  const trats = (await api('GET', '/tratamientos')).data;
  tratId = trats.find((t) => t.nombre === 'Semipermanente').id;
  await api('PUT', `/tratamientos/${tratId}`, { duracion_min: 90 });

  const r = await api('POST', '/turnos', { inicio: `${manana()} 18:30`, cliente_id: clienteId, usuario_id: empleadaId, tratamiento_id: tratId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  turno = r.data;
  assert.equal(turno.fin, `${manana()} 20:00:00`, 'fin = inicio + duración del tratamiento');
  assert.equal(turno.cliente, 'Lucía Pérez');
  assert.equal(turno.profesional, 'Empleada Demo');
  assert.equal(turno.color, '#3366aa');
  assert.equal(turno.google.sincronizado, true, JSON.stringify(turno.google));
  const ev = [...G.eventos.values()].at(-1);
  assert.equal(ev.cuenta, 'gaby@gmail.com');
  assert.equal(ev.summary, 'Semipermanente · Lucía Pérez (a confirmar)');
  assert.deepEqual(ev.attendees.map((a) => a.email), ['sol@gmail.com']);
  assert.equal(ev.sendUpdates, 'all');
  assert.equal(ev.start.dateTime, `${manana()}T18:30:00`);
  assert.equal(ev.id, `ce${salon}t${turno.id}`, 'id fijo del evento');
  assert.equal(G.mails.length, 0, 'lo cubre el cron de mañana: no se manda ahora');
  assert.deepEqual(ev.reminders.overrides.map((o) => o.method), ['email', 'popup']);
});

test('mover y confirmar el turno → se actualiza el mismo evento (respeta la duración)', async () => {
  const r = await api('PUT', `/turnos/${turno.id}`, { inicio: `${manana()} 21:00`, estado: 'confirmado' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.fin, `${manana()} 22:30:00`);
  assert.equal(G.eventos.size, 1);
  const ev = [...G.eventos.values()][0];
  assert.equal(ev.start.dateTime, `${manana()}T21:00:00`);
  assert.equal(ev.summary, 'Semipermanente · Lucía Pérez');
  assert.equal(ev.sendUpdates, 'all', 'cambió el horario: se avisa a la invitada');
  await api('PUT', `/turnos/${turno.id}`, { notas: 'Trae diseño' });
  assert.equal([...G.eventos.values()][0].sendUpdates, 'none', 'cambio menor: sin mail a la invitada');
});

test('superposición: avisa pero guarda', async () => {
  const r = await api('POST', '/turnos', { inicio: `${manana()} 22:00`, usuario_id: empleadaId }, 'empleada');
  assert.equal(r.status, 201);
  assert.equal(r.data.fin, `${manana()} 23:00:00`, 'sin tratamiento: 60 min');
  assert.match(r.data.avisos[0], /superpone/);
  assert.equal((await api('DELETE', `/turnos/${r.data.id}`, null, 'empleada')).status, 200);
  assert.equal(G.eventos.size, 1, 'al borrar el turno se borra su evento');
});

test('fechas inválidas → 400', async () => {
  assert.equal((await api('POST', '/turnos', { inicio: '2026-02-31 10:00' })).status, 400);
  assert.equal((await api('POST', '/turnos', { inicio: `${manana()} 25:00` })).status, 400);
  assert.equal((await api('GET', '/turnos?hasta=2026-13-45')).status, 400);
});

test('la profesional conecta su Google → el evento pasa a su calendario (sin invitación)', async () => {
  const c = await conectar('empleada', 'sol@gmail.com');
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal((await api('POST', '/google/sincronizar', {}, 'empleada')).status, 403, 'reenviar a Google es de dueña/encargada');
  const s = await api('POST', '/google/sincronizar', {}, 'dueno');
  assert.equal(s.data.sincronizados, 1, JSON.stringify(s.data));
  const evs = [...G.eventos.values()];
  assert.equal(evs.length, 1);
  assert.equal(evs[0].cuenta, 'sol@gmail.com');
  assert.deepEqual(evs[0].attendees, []);
});

test('cron de recordatorios: protegido, manda a la profesional y (si se activa) a la clienta, una sola vez', async () => {
  assert.equal((await api('GET', '/cron/recordatorios', null, null)).status, 401);
  await api('PUT', '/salon', { recordar_clientes: 1 });
  const r = await api('GET', '/cron/recordatorios', null, null, { Authorization: 'Bearer secreto-cron' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.enviados, 2, JSON.stringify(r.data));
  assert.deepEqual(G.mails.map((m) => m.para).sort(), ['lucia@gmail.com', 'sol@gmail.com']);
  assert.ok(G.mails.every((m) => m.desde === 'gaby@gmail.com'), 'salen de la cuenta del salón');
  const aClienta = G.mails.find((m) => m.para === 'lucia@gmail.com');
  assert.match(aClienta.asunto, /^Recordatorio: Semipermanente mañana/);
  assert.match(aClienta.html, /Hola Lucía/);
  const otra = await api('GET', '/cron/recordatorios', null, null, { Authorization: 'Bearer secreto-cron' });
  assert.equal(otra.data.enviados, 0, 'no repite');
});

test('reenviar el recordatorio a pedido: avisa si las clientas están desactivadas, y no en turnos cerrados', async () => {
  await api('PUT', '/salon', { recordar_clientes: 0 });
  let antes = G.mails.length;
  let r = await api('POST', `/turnos/${turno.id}/recordatorio`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.recordatorio.a, ['sol@gmail.com']);
  assert.equal(r.data.recordatorio.clientas_desactivado, true);
  assert.equal(G.mails.length, antes + 1);
  await api('PUT', '/salon', { recordar_clientes: 1 });
  antes = G.mails.length;
  r = await api('POST', `/turnos/${turno.id}/recordatorio`);
  assert.deepEqual(r.data.recordatorio.a.sort(), ['lucia@gmail.com', 'sol@gmail.com']);
  assert.equal(r.data.recordatorio.clientas_desactivado, false);
  assert.deepEqual(r.data.recordatorio_a.sort(), ['lucia@gmail.com', 'sol@gmail.com'], 'queda registrado en el turno');
  assert.equal(G.mails.length, antes + 2);
  const t2 = (await api('POST', '/turnos', { inicio: `${manana()} 21:00`, usuario_id: empleadaId, estado: 'cancelado' })).data;
  assert.equal((await api('POST', `/turnos/${t2.id}/recordatorio`)).status, 409);
  assert.equal((await api('POST', '/turnos/99999/recordatorio')).status, 404);
  await api('DELETE', `/turnos/${t2.id}`);
});

test('turno cargado cuando el cron que lo cubría ya pasó → recordatorio en el momento', async () => {
  const antes = G.mails.length;
  const t = await api('POST', '/turnos', { inicio: `${manana()} 09:00`, usuario_id: empleadaId, tratamiento_id: tratId });
  assert.equal(t.status, 201);
  assert.equal(G.mails.length, antes + 1);
  assert.equal(G.mails.at(-1).para, 'sol@gmail.com');
  assert.equal((await api('GET', '/cron/recordatorios', null, null, { Authorization: 'Bearer secreto-cron' })).data.enviados, 0, 'no se repite');
  await api('DELETE', `/turnos/${t.data.id}`);
});

test('cancelar quita el evento y reactivar lo restaura', async () => {
  await api('PUT', `/turnos/${turno.id}`, { estado: 'cancelado' });
  assert.equal(G.eventos.size, 0);
  assert.equal((await api('GET', `/turnos/${turno.id}`)).data.google, null);
  const r = await api('PUT', `/turnos/${turno.id}`, { estado: 'confirmado' });
  assert.equal(r.data.google.sincronizado, true, 'mismo id de evento: se restaura (409 → PATCH)');
  assert.equal(G.eventos.size, 1);
});

test('atención desde el turno: una sola vez, no en cancelados, y anular la devuelve a pendiente', async () => {
  const t2 = (await api('POST', '/turnos', { inicio: `${manana()} 19:00`, usuario_id: empleadaId, tratamiento_id: tratId, cliente_id: clienteId })).data;
  const datos = { tratamiento_id: tratId, usuario_id: empleadaId, cliente_id: clienteId, turno_id: t2.id };
  const a = await api('POST', '/atenciones', datos);
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.equal((await api('GET', `/turnos/${t2.id}`)).data.estado, 'atendido');
  assert.equal((await api('POST', '/atenciones', datos)).status, 409, 'no se registra dos veces');
  assert.equal((await api('POST', `/atenciones/${a.data.id}/anular`, { motivo: 'prueba' })).status, 200);
  assert.equal((await api('GET', `/turnos/${t2.id}`)).data.estado, 'confirmado');
  await api('PUT', `/turnos/${t2.id}`, { estado: 'cancelado' });
  assert.equal((await api('POST', '/atenciones', datos)).status, 409, 'cancelado: no');
});

test('baja de la profesional: sus eventos salen de su Google y vuelven al del salón', async () => {
  assert.ok([...G.eventos.values()].some((e) => e.cuenta === 'sol@gmail.com'));
  assert.equal((await api('DELETE', `/usuarios/${empleadaId}`)).status, 200);
  assert.ok(G.revocados.includes('rt-sol@gmail.com'));
  const evs = [...G.eventos.values()];
  assert.ok(evs.length && evs.every((e) => e.cuenta === 'gaby@gmail.com'), JSON.stringify(evs.map((e) => e.cuenta)));
  assert.ok(evs.every((e) => !e.attendees?.length), 'una ex empleada no se invita');
  assert.equal((await api('POST', '/turnos', { inicio: `${manana()} 20:00`, usuario_id: empleadaId })).status, 400, 'no se le asignan turnos');
});
