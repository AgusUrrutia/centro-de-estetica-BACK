// Autenticación por token Bearer opaco (sirve igual para web y Android).
// En la tabla `sesiones` se guarda solo el SHA-256 del token.
const crypto = require('crypto');
const { query } = require('./db');
const cfg = require('./config');
const { HttpError } = require('./util');
const { puede } = require('./permisos');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function crearSesion(q, usuarioId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const dispositivo = String(req.body?.dispositivo || req.get('user-agent') || '').slice(0, 150);
  await q(
    `INSERT INTO sesiones (usuario_id, token_hash, dispositivo, ip, expira_en)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [usuarioId, sha256(token), dispositivo, req.ip, cfg.tokenDias],
  );
  const [{ expira_en }] = await q('SELECT expira_en FROM sesiones WHERE token_hash = ?', [sha256(token)]);
  return { token, expira_en };
}

/** Middleware: exige token válido. Deja en req.usuario y req.salonId. */
async function autenticar(req, res, next) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
  if (!m) throw new HttpError(401, 'Falta el token de acceso');
  const [u] = await query(
    `SELECT u.id, u.salon_id, u.nombre, u.apellido, u.email, u.rol, u.comision_pct, u.debe_cambiar_pass,
            s.id AS sesion_id
     FROM sesiones s
     JOIN usuarios u ON u.id = s.usuario_id
     LEFT JOIN salones sa ON sa.id = u.salon_id
     WHERE s.token_hash = ? AND s.revocado = 0 AND s.expira_en > NOW()
       AND u.activo = 1 AND (u.salon_id IS NULL OR sa.activo = 1)`,
    [sha256(m[1])],
  );
  if (!u) throw new HttpError(401, 'Sesión inválida o vencida');
  req.usuario = u;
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
