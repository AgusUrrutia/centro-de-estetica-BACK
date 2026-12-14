// Administración de la plataforma (solo superadmin): alta de salones/marcas y su primer dueño.
const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { query, tx } = require('../db');
const { validar, z, v, limpio, noEncontrado } = require('../util');
const { soloSuperadmin } = require('../auth');
const { auditar } = require('../services/auditoria');
const { esquemaSalon } = require('./salon');

const r = Router();
r.use(soloSuperadmin);

r.get('/', async (req, res) => {
  res.json(await query(
    `SELECT s.*, (SELECT COUNT(*) FROM usuarios u WHERE u.salon_id = s.id AND u.activo = 1) AS usuarios_activos
     FROM salones s ORDER BY s.nombre`));
});

// POST /salones { slug, nombre, ...datos del salón, dueno: { nombre, apellido?, email, password } }
r.post('/', async (req, res) => {
  const d = validar(esquemaSalon.extend({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,60}$/, 'Solo minúsculas, números y guiones'),
    nombre: v.txt(120),
    dueno: z.object({
      nombre: v.txt(80),
      apellido: v.txtOpc(80),
      email: z.string().trim().toLowerCase().email(),
      password: z.string().min(8).max(100),
    }),
  }), req.body);
  const { dueno, ...salon } = d;
  const id = await tx(async (q) => {
    const { insertId } = await q('INSERT INTO salones SET ?', [limpio(salon)]);
    await q('INSERT INTO usuarios SET ?', [{
      salon_id: insertId, nombre: dueno.nombre, apellido: dueno.apellido ?? null, email: dueno.email,
      password_hash: await bcrypt.hash(dueno.password, 10), rol: 'dueno', debe_cambiar_pass: 1,
    }]);
    await auditar(q, { ...req, salonId: insertId }, 'crear', 'salon', insertId, { slug: salon.slug, dueno: dueno.email });
    return insertId;
  });
  const [s] = await query('SELECT * FROM salones WHERE id = ?', [id]);
  res.status(201).json(s);
});

// PUT /salones/:id { activo, ... } (p. ej. suspender un salón)
r.put('/:id', async (req, res) => {
  const d = validar(esquemaSalon.extend({ activo: v.bool.optional() }), req.body);
  const { affectedRows } = await query('UPDATE salones SET ? WHERE id = ?', [limpio(d), Number(req.params.id)]);
  if (!affectedRows) throw noEncontrado('Salón');
  const [s] = await query('SELECT * FROM salones WHERE id = ?', [Number(req.params.id)]);
  res.json(s);
});

module.exports = r;
