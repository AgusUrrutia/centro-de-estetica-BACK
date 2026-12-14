// ABM de usuarios del salón (empleados, encargados, dueños). Baja lógica: activo = 0.
const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, limpio, noEncontrado } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');

const r = Router();
r.use(requiere('usuarios.gestionar'));

const COLS = `id, salon_id, nombre, apellido, email, rol, telefono, dni, comision_pct, color_agenda, activo,
  debe_cambiar_pass, ultimo_acceso, creado_en, actualizado_en`;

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

async function buscar(id, salonId) {
  const [u] = await query(`SELECT ${COLS} FROM usuarios WHERE id = ? AND salon_id = ?`, [id, salonId]);
  if (!u) throw noEncontrado('Usuario');
  return u;
}

// GET /usuarios?activos=1&rol=empleado
r.get('/', async (req, res) => {
  const w = ['salon_id = ?'], p = [req.salonId];
  if (req.query.activos !== undefined) { w.push('activo = ?'); p.push(req.query.activos === '0' ? 0 : 1); }
  if (req.query.rol) { w.push('rol = ?'); p.push(String(req.query.rol)); }
  res.json(await query(`SELECT ${COLS} FROM usuarios WHERE ${w.join(' AND ')} ORDER BY activo DESC, nombre, apellido`, p));
});

r.get('/:id', async (req, res) => res.json(await buscar(Number(req.params.id), req.salonId)));

// POST /usuarios → queda con debe_cambiar_pass = 1
r.post('/', async (req, res) => {
  const { password, ...d } = validar(esquemaAlta, req.body);
  const id = await tx(async (q) => {
    const { insertId } = await q('INSERT INTO usuarios SET ?', [limpio({
      ...d, salon_id: req.salonId, password_hash: await bcrypt.hash(password, 10), debe_cambiar_pass: 1,
    })]);
    await auditar(q, req, 'crear', 'usuario', insertId, { ...d });
    return insertId;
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
    await tx(async (q) => {
      await q('UPDATE usuarios SET ? WHERE id = ? AND salon_id = ?', [d, id, req.salonId]);
      if (d.activo === 0) await q('UPDATE sesiones SET revocado = 1 WHERE usuario_id = ?', [id]);
      await auditar(q, req, 'editar', 'usuario', id, { antes: actual, cambios: d });
    });
  }
  res.json(await buscar(id, req.salonId));
});

// POST /usuarios/:id/password { password } → blanqueo por el dueño; cierra las sesiones del usuario
r.post('/:id/password', async (req, res) => {
  const id = Number(req.params.id);
  const d = validar(z.object({ password: z.string().min(8, 'Mínimo 8 caracteres').max(100) }), req.body);
  await buscar(id, req.salonId);
  await tx(async (q) => {
    await q('UPDATE usuarios SET password_hash = ?, debe_cambiar_pass = 1 WHERE id = ?', [await bcrypt.hash(d.password, 10), id]);
    await q('UPDATE sesiones SET revocado = 1 WHERE usuario_id = ?', [id]);
    await auditar(q, req, 'blanquear_password', 'usuario', id);
  });
  res.json({ ok: true });
});

// DELETE /usuarios/:id → baja lógica
r.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.usuario.id) throw new HttpError(400, 'No podés darte de baja a vos mismo');
  await buscar(id, req.salonId);
  await tx(async (q) => {
    await q('UPDATE usuarios SET activo = 0 WHERE id = ?', [id]);
    await q('UPDATE sesiones SET revocado = 1 WHERE usuario_id = ?', [id]);
    await auditar(q, req, 'baja', 'usuario', id);
  });
  res.json({ ok: true });
});

module.exports = r;
