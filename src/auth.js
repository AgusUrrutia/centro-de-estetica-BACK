// Autenticación por token Bearer opaco (sirve igual para web y Android).
// En la colección `sesiones` se guarda solo el SHA-256 del token.
const crypto = require('crypto');
const { col, ses } = require('./db');
const cfg = require('./config');
const { HttpError, ahora, fechaHoraLocal } = require('./util');
const { puede } = require('./permisos');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function crearSesion(s, usuarioId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const dispositivo = String(req.body?.dispositivo || req.get('user-agent') || '').slice(0, 150);
  const vence = new Date(Date.now() + cfg.tokenDias * 24 * 60 * 60 * 1000);
  const expira_en = fechaHoraLocal(vence);
  await col('sesiones').insertOne({
    usuario_id: usuarioId, token_hash: sha256(token), dispositivo, ip: req.ip ?? null,
    creado_en: ahora(), expira_en, revocado: 0,
    vence, // Date real: índice TTL que borra la sesión cuando vence
  }, ses(s));
  return { token, expira_en };
}

const CAMPOS_USUARIO = { nombre: 1, apellido: 1, email: 1, rol: 1, comision_pct: 1, debe_cambiar_pass: 1, salon_id: 1, activo: 1 };

/** Middleware: exige token válido. Deja en req.usuario y req.salonId. */
async function autenticar(req, res, next) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Falta el token de acceso');
  const sesion = await col('sesiones').findOne({ token_hash: sha256(m[1]), revocado: 0, expira_en: { $gt: ahora() } });
  const u = sesion && (await col('usuarios').findOne({ _id: sesion.usuario_id, activo: 1 }, { projection: CAMPOS_USUARIO }));
  const salonOk = u && (u.salon_id == null || (await col('salones').countDocuments({ _id: u.salon_id, activo: 1 })) > 0);
  if (!u || !salonOk) throw new HttpError(401, 'Sesión inválida o vencida');
  req.usuario = {
    id: u._id, salon_id: u.salon_id, nombre: u.nombre, apellido: u.apellido, email: u.email, rol: u.rol,
    comision_pct: u.comision_pct, debe_cambiar_pass: u.debe_cambiar_pass, sesion_id: sesion._id,
  };
  req.salonId = u.salon_id;
  // El superadmin no pertenece a un salón: elige con qué salón operar mediante el header X-Salon-Id
  if (u.rol === 'superadmin' && req.get('x-salon-id')) req.salonId = Number(req.get('x-salon-id')) || null;
  next();
}

/** Middleware: las rutas de negocio necesitan un salón resuelto. */
function requiereSalon(req, res, next) {
  if (!req.salonId) throw new HttpError(400, 'Indicá el salón con el header X-Salon-Id');
  next();
}

/** Middleware: exige un permiso (ver permisos.js). */
const requiere = (permiso) => (req, res, next) => {
  if (!puede(req.usuario, permiso)) throw new HttpError(403, 'No tenés permiso para esta acción');
  next();
};

const soloSuperadmin = (req, res, next) => {
  if (req.usuario?.rol !== 'superadmin') throw new HttpError(403, 'Solo para administración de la plataforma');
  next();
};

module.exports = { sha256, crearSesion, autenticar, requiereSalon, requiere, soloSuperadmin };
