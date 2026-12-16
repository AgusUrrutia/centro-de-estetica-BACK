// Administración de la plataforma (solo superadmin): alta de salones/marcas y su primer dueño.
const { Router } = require('express');
const bcrypt = require('bcryptjs');
const { col, tx, ses, doc, insertar, cambios, ES } = require('../db');
const { HttpError, validar, z, v, limpio, noEncontrado } = require('../util');
const { soloSuperadmin } = require('../auth');
const { auditar } = require('../services/auditoria');
const { esquemaSalon } = require('./salon');

const r = Router();
r.use(soloSuperadmin);

r.get('/', async (req, res) => {
  const [salones, cuentas] = await Promise.all([
    col('salones').find({}, { collation: ES }).sort({ nombre: 1 }).toArray(),
    col('usuarios').aggregate([{ $match: { activo: 1, salon_id: { $ne: null } } }, { $group: { _id: '$salon_id', n: { $sum: 1 } } }]).toArray(),
  ]);
  const n = new Map(cuentas.map((c) => [c._id, c.n]));
  res.json(salones.map((s) => ({ ...doc(s), usuarios_activos: n.get(s._id) || 0 })));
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
  // Validar antes de escribir (así también es seguro sin transacción)
  if (await col('salones').countDocuments({ slug: salon.slug })) throw new HttpError(409, 'Ya existe un salón con ese identificador');
  if (await col('usuarios').countDocuments({ email: dueno.email })) throw new HttpError(409, 'Ya existe un usuario con ese email');
  const hash = await bcrypt.hash(dueno.password, 10);
  const id = await tx(async (s) => {
    const salonId = await insertar('salones', limpio(salon), s);
    await insertar('usuarios', {
      salon_id: salonId, nombre: dueno.nombre, apellido: dueno.apellido ?? null, email: dueno.email,
      password_hash: hash, rol: 'dueno', debe_cambiar_pass: 1,
    }, s);
    await auditar(s, { ...req, salonId }, 'crear', 'salon', salonId, { slug: salon.slug, dueno: dueno.email });
    return salonId;
  });
  res.status(201).json(doc(await col('salones').findOne({ _id: id })));
});

// PUT /salones/:id { activo, ... } (p. ej. suspender un salón)
r.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const d = limpio(validar(esquemaSalon.extend({ activo: v.bool.optional() }), req.body));
  const { matchedCount } = await col('salones').updateOne({ _id: id }, { $set: cambios('salones', d) });
  if (!matchedCount) throw noEncontrado('Salón');
  res.json(doc(await col('salones').findOne({ _id: id })));
});

module.exports = r;
