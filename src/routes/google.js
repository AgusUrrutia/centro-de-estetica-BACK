// Conexión de cada usuario con su cuenta de Google (Calendar + Gmail).
//   GET    /google/estado        → si el servidor tiene Google configurado, mi conexión y la cuenta del salón
//   POST   /google/conectar      → { url } para mandar al usuario a la pantalla de permisos de Google
//   GET    /google/callback      → (pública) Google vuelve acá
//   POST   /google/completar     → (web) el mismo navegador que empezó termina la conexión con su sesión
//   DELETE /google/conexion      → desconecta mi cuenta (borra mis eventos futuros y revoca el permiso)
//   POST   /google/sincronizar   → vuelve a mandar a Google los turnos próximos del salón
//   POST   /google/probar-mail   → me manda un mail de prueba desde la cuenta del salón
//
// Seguridad del ida y vuelta (que nadie pueda "pegar" el Google de otra persona a su usuario):
//   - El `state` va firmado (HMAC), vence a los 10 min y se usa UNA sola vez.
//   - Web: el callback NO guarda nada; devuelve el code al front (al navegador que autorizó). El front lo completa con
//     POST /google/completar llevando SU sesión y un nonce que solo ese navegador tiene (sessionStorage) → tiene que
//     coincidir con el usuario y el hash del nonce que quedaron en el state.
//   - App Android: Google no deja autorizar dentro de la app, se hace en el navegador del celular y no se puede volver
//     con la sesión → ahí se exige que la cuenta de Google sea la del MAIL REGISTRADO del usuario.
const crypto = require('crypto');
const { Router } = require('express');
const cfg = require('../config');
const { col } = require('../db');
const { HttpError, validar, z, nombreCompleto } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');
const google = require('../services/google');
const { sincronizarTurno, cuentaSalon, esMailReal, desconectarUsuario, enParalelo, esc } = require('../services/agenda');
const { ahora } = require('../util');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('base64url');

/** ¿Se puede volver a esta URL del front? Solo orígenes conocidos (evita redirecciones abiertas). */
function volverValido(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const permitidos = cfg.corsOrigins === '*'
    ? ['http://localhost:5173', 'http://localhost:4173', 'https://localhost'] // desarrollo
    : cfg.corsOrigins.split(',').map((x) => x.trim().replace(/\/+$/, ''));
  if (cfg.appUrl) permitidos.push(cfg.appUrl);
  return permitidos.includes(u.origin);
}
const esApp = (volver) => /^https:\/\/localhost(\/|$)/.test(volver); // origen de la WebView de Capacitor

const vistaCuenta = (c) => (c ? { email: c.email, estado: c.estado, error: c.error ?? null, calendario: !!c.calendario, gmail: !!c.gmail, conectado_en: c.conectado_en } : null);

const r = Router();

r.get('/estado', async (req, res) => {
  const mia = await col('google_cuentas').findOne({ usuario_id: req.usuario.id });
  const salon = await cuentaSalon(req.salonId, 'gmail') || await cuentaSalon(req.salonId, 'calendario');
  res.json({
    configurado: google.configurado(),
    cuenta: vistaCuenta(mia),
    salon: salon ? { email: salon.email, usuario: nombreCompleto(salon.usuario), gmail: !!salon.gmail, calendario: !!salon.calendario } : null,
    mi_email: req.usuario.email,
    mi_email_valido: esMailReal(req.usuario.email),
  });
});

r.post('/conectar', async (req, res) => {
  google.exigirConfig();
  const { volver, nonce } = validar(z.object({ volver: z.string().max(500), nonce: z.string().min(16).max(200).optional() }), req.body);
  if (!volverValido(volver)) throw new HttpError(400, 'La dirección de regreso no está permitida (revisá CORS_ORIGINS / APP_URL en el servidor)');
  const app = esApp(volver);
  if (!app && !nonce) throw new HttpError(400, 'Falta el nonce de la conexión');
  if (app && !esMailReal(req.usuario.email)) throw new HttpError(400, `Desde la app hay que conectar la cuenta de Google de tu mail registrado (${req.usuario.email}). Conectala desde la web, o pedí que cambien tu email.`);
  const estado = google.firmarEstado({ u: req.usuario.id, s: req.salonId, v: volver, m: app ? 'app' : 'web', h: app ? null : sha256(nonce) });
  res.json({ url: google.urlAutorizacion(estado, req.usuario.email) });
});

/** Valida el usuario y guarda la cuenta. `exigirMail`: la cuenta de Google tiene que ser la del mail registrado. */
async function terminar({ code, d, ip, exigirMail }) {
  const u = await col('usuarios').findOne({ _id: d.u, activo: 1 }, { projection: { email: 1, salon_id: 1, nombre: 1 } });
  if (!u) throw new HttpError(400, 'Usuario inválido');
  const cuenta = await google.canjearCodigo(code);
  if (exigirMail && cuenta.email !== String(u.email).toLowerCase()) {
    throw new HttpError(400, `Elegiste la cuenta ${cuenta.email}, pero tu usuario es ${u.email}. Desde la app solo se puede conectar esa cuenta (desde la web podés conectar otra).`);
  }
  const email = await google.guardarConexion({ usuarioId: d.u, salonId: d.s, cuenta });
  await auditar(null, { salonId: d.s, usuario: { id: d.u }, ip }, 'conectar', 'google', d.u, { email });
  return email;
}

r.post('/completar', async (req, res) => {
  google.exigirConfig();
  const b = validar(z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(4000), nonce: z.string().min(16).max(200) }), req.body);
  const d = google.leerEstado(b.state);
  if (d.m !== 'web' || d.u !== req.usuario.id || !d.h || d.h !== sha256(b.nonce)) {
    throw new HttpError(403, 'Esta conexión con Google la empezó otra persona u otro navegador. Volvé a intentar desde tu Agenda.');
  }
  await google.consumirEstado(d);
  const email = await terminar({ code: b.code, d, ip: req.ip, exigirMail: false });
  res.json({ ok: true, email });
});

r.delete('/conexion', async (req, res) => {
  const c = await desconectarUsuario(req.usuario.id);
  if (c) await auditar(null, req, 'desconectar', 'google', c._id, { email: c.email });
  res.json({ ok: true });
});

r.post('/sincronizar', requiere('agenda.configurar'), async (req, res) => {
  google.exigirConfig();
  const turnos = await col('turnos').find({ salon_id: req.salonId, inicio: { $gte: ahora() }, estado: { $in: ['reservado', 'confirmado'] } }, { projection: { _id: 1 } })
    .sort({ inicio: 1 }).limit(100).toArray();
  let ok = 0, errores = 0, hechos = 0;
  const { cortado } = await enParalelo(turnos, 5, async (t) => {
    const g = await sincronizarTurno(t._id);
    hechos++;
    if (g?.error) errores++; else if (g) ok++;
  }, Date.now() + 40000);
  res.json({ turnos: turnos.length, sincronizados: ok, errores, sin_cuenta: hechos - ok - errores, pendientes: cortado ? turnos.length - hechos : 0 });
});

r.post('/probar-mail', requiere('agenda.configurar'), async (req, res) => {
  google.exigirConfig();
  const salon = await cuentaSalon(req.salonId, 'gmail');
  if (!salon) throw new HttpError(400, 'El salón todavía no tiene una cuenta de Google con Gmail conectada (la conecta la dueña desde la Agenda)');
  if (!esMailReal(req.usuario.email)) throw new HttpError(400, `Tu email (${req.usuario.email}) no es un mail real: cambialo en Usuarios para recibir avisos`);
  const s = await col('salones').findOne({ _id: req.salonId }, { projection: { nombre: 1, color_primario: 1 } });
  const color = /^#[0-9a-f]{6}$/i.test(s.color_primario || '') ? s.color_primario : '#b4517a';
  await google.enviarMail(salon, {
    para: req.usuario.email, nombreRemitente: s.nombre, asunto: `Prueba de avisos — ${s.nombre}`,
    html: `<div style="font-family:Arial,sans-serif"><h2 style="color:${color}">✿ ${esc(s.nombre)}</h2><p>Hola ${esc(req.usuario.nombre)}: así van a llegar los recordatorios de turnos.</p></div>`,
  });
  res.json({ ok: true, para: req.usuario.email, desde: salon.email });
});

/** Pública: Google redirige acá después de que el usuario acepta (o rechaza) los permisos. */
async function callback(req, res) {
  let volver = cfg.appUrl || null, app = false;
  const pagina = (ok, texto) => res.status(ok ? 200 : 400).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<div style="font-family:Arial,sans-serif;text-align:center;padding:40px 20px"><h2 style="color:#b4517a">✿ ${ok ? 'Google conectado' : 'No se pudo conectar Google'}</h2>
<p>${esc(texto)}</p><p style="color:#777">${ok ? 'Ya podés cerrar esta pestaña y volver a la app.' : 'Volvé a la app e intentá de nuevo.'}</p></div>`);
  const alFront = (q) => res.redirect(`${volver.replace(/#.*$/, '')}#/agenda?${new URLSearchParams(q)}`);
  const fin = (estado, detalle) => {
    if (app || !volver) return pagina(estado === 'ok', estado === 'ok' ? `Cuenta: ${detalle}` : detalle);
    alFront({ google: estado, ...(detalle ? { detalle: String(detalle).slice(0, 200) } : {}) });
  };
  try {
    const d = google.leerEstado(req.query.state);
    volver = d.v; app = d.m === 'app';
    if (req.query.error) return fin('cancelado', req.query.error === 'access_denied' ? 'Cancelaste la conexión con Google' : String(req.query.error));
    if (!req.query.code) throw new HttpError(400, 'Google no devolvió el código de autorización');
    if (!app) return alFront({ google_code: String(req.query.code), google_state: String(req.query.state) }); // lo completa el front
    await google.consumirEstado(d);
    fin('ok', await terminar({ code: String(req.query.code), d, ip: req.ip, exigirMail: true }));
  } catch (e) {
    console.error('Google callback:', e.message);
    fin('error', e instanceof HttpError ? e.message : 'Google no aceptó la conexión. Probá de nuevo.');
  }
}

module.exports = r;
module.exports.callback = callback;
