// ABM de usuarios del salón (empleados, encargados, dueños). Baja lógica: activo = 0.
const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { col, tx, ses, doc, insertar, cambios, ES } = require('../db');
const { HttpError, validar, z, v, limpio, noEncontrado } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');
const { desconectarUsuario } = require('../services/agenda');

const r = Router();
r.use(requiere('usuarios.gestionar'));

const SIN_HASH = { projection: { password_hash: 0 } }; // nunca devolver el hash

const ROLES_SALON = ['dueno', 'encargado', 'empleado'];
const base = {
  nombre: v.txt(80),
  apellido: v.txtOpc(80),
  email: z.string().trim().toLowerCase().email().max(120),
  rol: z.enum(ROLES_SALON),
  telefono: v.txtOpc(40),
  dni: v.txtOpc(20),
  comision_pct: z.coerce.number().min(0).max(100),
  color_agenda: z.preprocess((x) => (x === '' ? null : x), v.color.nullable()).optional(),
};
const esquemaAlta = z.object({ ...base, password: z.string().min(8, 'Mínimo 8 caracteres').max(100), comision_pct: base.comision_pct.optional(), rol: base.rol.optional() });
const esquemaEdicion = z.object(base).partial().extend({ activo: v.bool.optional() });

async function buscar(id, salonId, s) {
  const u = await col('usuarios').findOne({ _id: id, salon_id: salonId }, ses(s, SIN_HASH));
  if (!u) throw noEncontrado('Usuario');
  return doc(u);
}

// GET /usuarios?activos=1&rol=empleado
r.get('/', async (req, res) => {
  const f = { salon_id: req.salonId };
  if (req.query.activos !== undefined) f.activo = req.query.activos === '0' ? 0 : 1;
  if (req.query.rol) f.rol = String(req.query.rol);
  const lista = await col('usuarios').find(f, { ...SIN_HASH, collation: ES }).sort({ activo: -1, nombre: 1, apellido: 1 }).toArray();
  res.json(lista.map(doc));
});

r.get('/:id', async (req, res) => res.json(await buscar(Number(req.params.id), req.salonId)));

// POST /usuarios → queda con debe_cambiar_pass = 1
r.post('/', async (req, res) => {
  const { password, ...d } = validar(esquemaAlta, req.body);
  const hash = await bcrypt.hash(password, 10);
  const id = await tx(async (s) => {
    const nuevo = await insertar('usuarios', limpio({ ...d, salon_id: req.salonId, password_hash: hash, debe_cambiar_pass: 1 }), s);
    await auditar(s, req, 'crear', 'usuario', nuevo, { ...d });
    return nuevo;
  });
  res.status(201).json(await buscar(id, req.salonId));
});

r.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const d = limpio(validar(esquemaEdicion, req.body));
  const actual = await buscar(id, req.salonId);
  if (id === req.usuario.id && (d.activo === 0 || (d.rol && d.rol !== actual.rol))) {
    throw new HttpError(400, 'No podés desactivarte ni cambiarte el rol a vos mismo');
  }
  if (Object.keys(d).length) {
    await tx(async (s) => {
      await col('usuarios').updateOne({ _id: id, salon_id: req.salonId }, { $set: cambios('usuarios', d) }, ses(s));
      if (d.activo === 0) await col('sesiones').updateMany({ usuario_id: id }, { $set: { revocado: 1 } }, ses(s));
      await auditar(s, req, 'editar', 'usuario', id, { antes: actual, cambios: d });
    });
    if (d.activo === 0) await desconectarUsuario(id).catch((e) => console.error('Google, baja de usuario', id, e.message));
  }
  res.json(await buscar(id, req.salonId));
});

// POST /usuarios/:id/password { password } → blanqueo por el dueño; cierra las sesiones del usuario
r.post('/:id/password', async (req, res) => {
  const id = Number(req.params.id);
  const d = validar(z.object({ password: z.string().min(8, 'Mínimo 8 caracteres').max(100) }), req.body);
  await buscar(id, req.salonId);
  const hash = await bcrypt.hash(d.password, 10);
  await tx(async (s) => {
    await col('usuarios').updateOne({ _id: id }, { $set: cambios('usuarios', { password_hash: hash, debe_cambiar_pass: 1 }) }, ses(s));
    await col('sesiones').updateMany({ usuario_id: id }, { $set: { revocado: 1 } }, ses(s));
    await auditar(s, req, 'blanquear_password', 'usuario', id);
  });
  res.json({ ok: true });
});

// DELETE /usuarios/:id → baja lógica
r.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.usuario.id) throw new HttpError(400, 'No podés darte de baja a vos mismo');
  await buscar(id, req.salonId);
  await tx(async (s) => {
    await col('usuarios').updateOne({ _id: id }, { $set: cambios('usuarios', { activo: 0 }) }, ses(s));
    await col('sesiones').updateMany({ usuario_id: id }, { $set: { revocado: 1 } }, ses(s));
    await auditar(s, req, 'baja', 'usuario', id);
  });
  // Sus eventos futuros salen de su Google personal (tienen datos de clientas) y se revoca el permiso
  await desconectarUsuario(id).catch((e) => console.error('Google, baja de usuario', id, e.message));
  res.json({ ok: true });
});

module.exports = r;
