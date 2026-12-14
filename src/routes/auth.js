const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { query, tx } = require('../db');
const { HttpError, validar, z, v } = require('../util');
const { crearSesion, autenticar } = require('../auth');
const { permisosDe } = require('../permisos');
const { auditar } = require('../services/auditoria');

const r = Router();

// Freno simple contra fuerza bruta: 8 intentos fallidos por email cada 15 minutos (en memoria).
const fallos = new Map();
const VENTANA_MS = 15 * 60 * 1000;
function bloqueado(email) {
  const f = fallos.get(email);
  if (!f) return false;
  if (Date.now() - f.desde > VENTANA_MS) { fallos.delete(email); return false; }
  return f.n >= 8;
}
function registrarFallo(email) {
  const f = fallos.get(email);
  if (!f || Date.now() - f.desde > VENTANA_MS) fallos.set(email, { n: 1, desde: Date.now() });
  else f.n++;
}

const COLS_SALON = `id, slug, nombre, logo_url, color_primario, color_suave, margen_objetivo, dias_mes, dias_semana,
  redondeo, moneda, zona_horaria`;

async function perfil(usuario, salonId) {
  const [salon] = salonId ? await query(`SELECT ${COLS_SALON} FROM salones WHERE id = ?`, [salonId]) : [null];
  const { sesion_id, ...u } = usuario;
  return { usuario: u, salon: salon || null, permisos: permisosDe(usuario) };
}

const esquemaLogin = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
  dispositivo: z.string().max(150).optional(),
});

// POST /auth/login → { token, expira_en, usuario, salon, permisos }
r.post('/login', async (req, res) => {
  const d = validar(esquemaLogin, req.body);
  if (bloqueado(d.email)) throw new HttpError(429, 'Demasiados intentos. Probá de nuevo en unos minutos.');

  const [u] = await query(
    `SELECT u.*, sa.activo AS salon_activo FROM usuarios u LEFT JOIN salones sa ON sa.id = u.salon_id WHERE u.email = ?`,
    [d.email],
  );
  const ok = u && u.activo && (u.salon_id == null || u.salon_activo) && (await bcrypt.compare(d.password, u.password_hash));
  if (!ok) {
    registrarFallo(d.email);
    throw new HttpError(401, 'Email o contraseña incorrectos');
  }
  fallos.delete(d.email);

  const sesion = await tx(async (q) => {
    const s = await crearSesion(q, u.id, req);
    await q('UPDATE usuarios SET ultimo_acceso = NOW() WHERE id = ?', [u.id]);
    await auditar(q, { ...req, salonId: u.salon_id, usuario: u }, 'login', 'usuario', u.id);
    return s;
  });
  const usuario = {
    id: u.id, salon_id: u.salon_id, nombre: u.nombre, apellido: u.apellido, email: u.email,
    rol: u.rol, comision_pct: u.comision_pct, debe_cambiar_pass: u.debe_cambiar_pass,
  };
  res.json({ ...sesion, ...(await perfil(usuario, u.salon_id)) });
});

// Desde acá, requieren token
r.use(autenticar);

// GET /auth/me → usuario, salón (marca + parámetros) y permisos
r.get('/me', async (req, res) => {
  res.json(await perfil(req.usuario, req.salonId));
});

// POST /auth/logout → revoca el token actual
r.post('/logout', async (req, res) => {
  await query('UPDATE sesiones SET revocado = 1 WHERE id = ?', [req.usuario.sesion_id]);
  res.json({ ok: true });
});

// POST /auth/cambiar-password { actual, nueva } → revoca las demás sesiones del usuario
r.post('/cambiar-password', async (req, res) => {
  const d = validar(z.object({ actual: z.string().min(1), nueva: z.string().min(8, 'Mínimo 8 caracteres').max(100) }), req.body);
  const [u] = await query('SELECT password_hash FROM usuarios WHERE id = ?', [req.usuario.id]);
  if (!(await bcrypt.compare(d.actual, u.password_hash))) throw new HttpError(400, 'La contraseña actual no es correcta');
  await tx(async (q) => {
    await q('UPDATE usuarios SET password_hash = ?, debe_cambiar_pass = 0 WHERE id = ?', [await bcrypt.hash(d.nueva, 10), req.usuario.id]);
    await q('UPDATE sesiones SET revocado = 1 WHERE usuario_id = ? AND id <> ?', [req.usuario.id, req.usuario.sesion_id]);
    await auditar(q, req, 'cambiar_password', 'usuario', req.usuario.id);
  });
  res.json({ ok: true });
});

module.exports = r;
