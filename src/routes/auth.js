const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { col, tx, ses, doc } = require('../db');
const { HttpError, validar, z, ahora } = require('../util');
const { crearSesion, autenticar } = require('../auth');
const { permisosDe } = require('../permisos');
const { auditar } = require('../services/auditoria');

const r = Router();

// Freno contra fuerza bruta: 8 intentos fallidos por email cada 15 minutos. Se guarda en la base (no en memoria)
// porque en Vercel cada invocación puede correr en otro proceso. La colección se limpia sola (índice TTL).
const VENTANA_MS = 15 * 60 * 1000;
const MAX_FALLOS = 8;
const bloqueado = async (email) =>
  (await col('intentos_login').countDocuments({ email, fecha: { $gt: new Date(Date.now() - VENTANA_MS) } })) >= MAX_FALLOS;
const registrarFallo = (email, req) => col('intentos_login').insertOne({ email, ip: req.ip ?? null, fecha: new Date() });

const CAMPOS_SALON = {
  slug: 1, nombre: 1, logo_url: 1, color_primario: 1, color_suave: 1, margen_objetivo: 1, dias_mes: 1, dias_semana: 1,
  redondeo: 1, moneda: 1, zona_horaria: 1,
};

async function perfil(usuario, salonId) {
  const salon = salonId ? doc(await col('salones').findOne({ _id: salonId }, { projection: CAMPOS_SALON })) : null;
  const { sesion_id, ...u } = usuario;
  return { usuario: u, salon: salon || null, permisos: permisosDe(usuario) };
}

const HASH_FALSO = '$2b$10$65gV0l1BlSTaT0IYqK9/x.M7.dm/33s/2xFEivD7iN2jR.m9Fu6Zq'; // bcrypt de un texto al azar
const esquemaLogin = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
  dispositivo: z.string().max(150).optional(),
});

// POST /auth/login → { token, expira_en, usuario, salon, permisos }
r.post('/login', async (req, res) => {
  const d = validar(esquemaLogin, req.body);
  if (await bloqueado(d.email)) throw new HttpError(429, 'Demasiados intentos. Probá de nuevo en unos minutos.');

  const u = await col('usuarios').findOne({ email: d.email });
  const salonActivo = u && (u.salon_id == null || (await col('salones').countDocuments({ _id: u.salon_id, activo: 1 })) > 0);
  // Si el usuario no existe igual se corre bcrypt (contra un hash fijo): así la respuesta tarda lo mismo y no delata qué emails existen
  const ok = (await bcrypt.compare(d.password, u?.password_hash || HASH_FALSO)) && u && u.activo && salonActivo;
  if (!ok) {
    await registrarFallo(d.email, req);
    throw new HttpError(401, 'Email o contraseña incorrectos');
  }
  await col('intentos_login').deleteMany({ email: d.email });

  const usuario = {
    id: u._id, salon_id: u.salon_id, nombre: u.nombre, apellido: u.apellido, email: u.email,
    rol: u.rol, comision_pct: u.comision_pct, debe_cambiar_pass: u.debe_cambiar_pass,
  };
  const sesion = await tx(async (s) => {
    const x = await crearSesion(s, u._id, req);
    await col('usuarios').updateOne({ _id: u._id }, { $set: { ultimo_acceso: ahora() } }, ses(s));
    await auditar(s, { ...req, salonId: u.salon_id, usuario }, 'login', 'usuario', u._id);
    return x;
  });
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
  await col('sesiones').updateOne({ _id: req.usuario.sesion_id }, { $set: { revocado: 1 } });
  res.json({ ok: true });
});

// POST /auth/cambiar-password { actual, nueva } → revoca las demás sesiones del usuario
r.post('/cambiar-password', async (req, res) => {
  const d = validar(z.object({ actual: z.string().min(1), nueva: z.string().min(8, 'Mínimo 8 caracteres').max(100) }), req.body);
  const u = await col('usuarios').findOne({ _id: req.usuario.id }, { projection: { password_hash: 1 } });
  if (!(await bcrypt.compare(d.actual, u.password_hash))) throw new HttpError(400, 'La contraseña actual no es correcta');
  const hash = await bcrypt.hash(d.nueva, 10);
  await tx(async (s) => {
    await col('usuarios').updateOne({ _id: req.usuario.id }, { $set: { password_hash: hash, debe_cambiar_pass: 0, actualizado_en: ahora() } }, ses(s));
    await col('sesiones').updateMany({ usuario_id: req.usuario.id, _id: { $ne: req.usuario.sesion_id } }, { $set: { revocado: 1 } }, ses(s));
    await auditar(s, req, 'cambiar_password', 'usuario', req.usuario.id);
  });
  res.json({ ok: true });
});

module.exports = r;
