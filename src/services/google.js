// Integración con Google, sin librerías (fetch de Node 20):
//   - OAuth 2.0 (cada usuario conecta SU cuenta de Google desde la Agenda),
//   - Google Calendar (eventos de los turnos) y Gmail (mails de recordatorio).
// Los refresh tokens se guardan CIFRADOS (AES-256-GCM) en la colección `google_cuentas`; nunca salen por la API.
const crypto = require('crypto');
const cfg = require('../config');
const { col, insertar } = require('../db');
const { HttpError, ahora } = require('../util');

const G = cfg.google;
const SCOPES = [
  'openid', 'email',
  'https://www.googleapis.com/auth/calendar.events', // crear/editar/borrar los eventos de los turnos
  'https://www.googleapis.com/auth/gmail.send',      // mandar los recordatorios desde la cuenta del salón
];

const configurado = () => Boolean(G.clientId && G.clientSecret && G.redirectUri && G.clave);
function exigirConfig() {
  if (!configurado()) throw new HttpError(503, 'La conexión con Google no está configurada en el servidor (faltan las variables GOOGLE_*)');
}

// ---- Cifrado de tokens y firma del "state" ----
const claveDe = (uso) => crypto.createHash('sha256').update(`${uso}:${G.clave}`).digest();

function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', claveDe('tokens'), iv);
  const dato = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), dato].map((b) => b.toString('base64url')).join('.');
}
function descifrar(s) {
  const [iv, tag, dato] = String(s).split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', claveDe('tokens'), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(dato), d.final()]).toString('utf8');
}

/** "state" del OAuth: datos firmados con HMAC y vencimiento (10 min). Evita CSRF y que alguien conecte la cuenta en otro usuario. */
function firmarEstado(datos) {
  const cuerpo = Buffer.from(JSON.stringify({ ...datos, exp: Date.now() + 10 * 60 * 1000, n: crypto.randomBytes(6).toString('hex') })).toString('base64url');
  const firma = crypto.createHmac('sha256', claveDe('state')).update(cuerpo).digest('base64url');
  return `${cuerpo}.${firma}`;
}
function leerEstado(estado) {
  const [cuerpo, firma] = String(estado || '').split('.');
  const esperada = cuerpo && crypto.createHmac('sha256', claveDe('state')).update(cuerpo).digest('base64url');
  if (!firma || !esperada || firma.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) {
    throw new HttpError(400, 'El enlace de Google no es válido. Volvé a intentar desde la app.');
  }
  const d = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8'));
  if (d.exp < Date.now()) throw new HttpError(400, 'El enlace de Google venció. Volvé a intentar desde la app.');
  return d;
}

// ---- OAuth ----
function urlAutorizacion(estado, email) {
  exigirConfig();
  const p = new URLSearchParams({
    client_id: G.clientId, redirect_uri: G.redirectUri, response_type: 'code', scope: SCOPES.join(' '),
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: estado,
  });
  if (email && !/\.local$/i.test(email)) p.set('login_hint', email);
  return `${G.authUrl}?${p}`;
}

async function pedirToken(params) {
  const res = await fetch(G.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: G.clientId, client_secret: G.clientSecret, ...params }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(`Google: ${data.error_description || data.error || res.status}`);
    e.codigo = data.error;
    throw e;
  }
  return data;
}

/** El "state" se usa una sola vez (colección con TTL): un link de Google no se puede reutilizar. */
async function consumirEstado(d) {
  try {
    await col('google_estados').insertOne({ _id: d.n, usado_en: ahora(), vence: new Date(d.exp + 60000) });
  } catch (e) {
    if (e.code === 11000) throw new HttpError(400, 'Ese enlace de Google ya se usó. Volvé a intentar desde la app.');
    throw e;
  }
}

/** Canjea el code de Google por los tokens. Devuelve { email, refresh, calendario, gmail }. */
async function canjearCodigo(code) {
  exigirConfig();
  const t = await pedirToken({ code, grant_type: 'authorization_code', redirect_uri: G.redirectUri });
  if (!t.refresh_token) throw new HttpError(400, 'Google no devolvió el permiso permanente. Quitá el acceso de la app en tu cuenta de Google y volvé a conectar.');
  // El id_token viene directo de Google por HTTPS (no de un tercero): alcanza con leer su contenido
  const perfil = JSON.parse(Buffer.from(String(t.id_token || '').split('.')[1] || 'e30', 'base64url').toString('utf8'));
  if (!perfil.email) throw new HttpError(400, 'No se pudo leer el email de la cuenta de Google');
  const permisos = String(t.scope || '').split(' ');
  return {
    email: perfil.email.toLowerCase(), refresh: t.refresh_token,
    calendario: permisos.some((x) => x.endsWith('/calendar.events')) ? 1 : 0,
    gmail: permisos.some((x) => x.endsWith('/gmail.send')) ? 1 : 0,
  };
}

/** Guarda (o reemplaza) la cuenta de Google del usuario. */
async function guardarConexion({ usuarioId, salonId, cuenta }) {
  const datos = {
    salon_id: salonId, email: cuenta.email, refresh_cifrado: cifrar(cuenta.refresh), calendario: cuenta.calendario, gmail: cuenta.gmail,
    estado: 'activa', error: null, conectado_en: ahora(),
  };
  const previa = await col('google_cuentas').findOne({ usuario_id: usuarioId });
  if (previa) {
    await col('google_cuentas').updateOne({ _id: previa._id }, { $set: datos });
    cacheTokens.delete(previa._id);
  } else {
    await insertar('google_cuentas', { usuario_id: usuarioId, ...datos });
  }
  return datos.email;
}

async function desconectar(cuenta) {
  try {
    await fetch(`${G.revokeUrl}?token=${encodeURIComponent(descifrar(cuenta.refresh_cifrado))}`, { method: 'POST', signal: AbortSignal.timeout(8000) });
  } catch { /* si Google no responde, igual se borra de nuestro lado */ }
  cacheTokens.delete(cuenta._id);
  await col('google_cuentas').deleteOne({ _id: cuenta._id });
}

// ---- Access tokens (se renuevan con el refresh token; cache en memoria por invocación) ----
const cacheTokens = new Map();
async function accessToken(cuenta) {
  const c = cacheTokens.get(cuenta._id);
  if (c && c.vence > Date.now() + 60000) return c.token;
  try {
    const t = await pedirToken({ refresh_token: descifrar(cuenta.refresh_cifrado), grant_type: 'refresh_token' });
    cacheTokens.set(cuenta._id, { token: t.access_token, vence: Date.now() + (t.expires_in || 3600) * 1000 });
    return t.access_token;
  } catch (e) {
    if (e.codigo === 'invalid_grant') {
      // El usuario quitó el acceso desde Google (o venció): queda marcada para que reconecte
      await col('google_cuentas').updateOne({ _id: cuenta._id }, { $set: { estado: 'revocada', error: 'Google rechazó el acceso: volvé a conectar la cuenta' } });
    }
    throw e;
  }
}

async function llamar(cuenta, method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken(cuenta)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = new Error(`Google ${res.status}: ${data?.error?.message || res.statusText}`);
    e.status = res.status;
    throw e;
  }
  return data;
}

// ---- Calendar ----
const urlEventos = (calendario = 'primary') => `${G.calendarUrl}/calendars/${encodeURIComponent(calendario)}/events`;

// avisar = mandar mail de invitación/actualización a los invitados (solo al crear o cuando cambia el horario)
const conAvisos = (evento, avisar) => `sendUpdates=${avisar && evento.attendees?.length ? 'all' : 'none'}`;
const crearEvento = (cuenta, evento, avisar = true) => llamar(cuenta, 'POST', `${urlEventos()}?${conAvisos(evento, avisar)}`, evento);
const actualizarEvento = (cuenta, id, evento, avisar = false) => llamar(cuenta, 'PATCH', `${urlEventos()}/${encodeURIComponent(id)}?${conAvisos(evento, avisar)}`, evento);
async function borrarEvento(cuenta, id) {
  try {
    await llamar(cuenta, 'DELETE', `${urlEventos()}/${encodeURIComponent(id)}?sendUpdates=all`);
  } catch (e) {
    if (e.status !== 404 && e.status !== 410) throw e; // ya no existía
  }
}

// ---- Gmail ----
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const encabezado = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/** Manda un mail HTML desde la cuenta de Google conectada. */
async function enviarMail(cuenta, { para, asunto, html, nombreRemitente }) {
  const limpio = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
  const mime = [
    `From: ${nombreRemitente ? `${encabezado(limpio(nombreRemitente))} <${cuenta.email}>` : cuenta.email}`,
    `To: ${limpio(para)}`,
    `Subject: ${encabezado(limpio(asunto))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(html).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
  return llamar(cuenta, 'POST', `${G.gmailUrl}/users/me/messages/send`, { raw: Buffer.from(mime, 'utf8').toString('base64url') });
}

module.exports = {
  SCOPES, configurado, exigirConfig, firmarEstado, leerEstado, consumirEstado, urlAutorizacion, canjearCodigo, guardarConexion, desconectar,
  crearEvento, actualizarEvento, borrarEvento, enviarMail, cifrar, descifrar,
};
