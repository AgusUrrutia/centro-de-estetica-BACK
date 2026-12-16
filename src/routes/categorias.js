const { Router } = require('express');
const { col, tx, ses, doc, insertar, porId, ES } = require('../db');
const { validar, z, v, limpio } = require('../util');
const { requiere } = require('../auth');

const r = Router();
const esquema = z.object({ nombre: v.txt(80), orden: z.coerce.number().int().optional(), activo: v.bool.optional() });

r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const lista = await col('categorias').find({ salon_id: req.salonId }, { collation: ES }).sort({ orden: 1, nombre: 1 }).toArray();
  res.json(lista.map(doc));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const d = limpio(validar(esquema, req.body));
  if (d.orden === undefined) {
    const [ult] = await col('categorias').find({ salon_id: req.salonId }).sort({ orden: -1 }).limit(1).toArray();
    d.orden = (ult?.orden || 0) + 1;
  }
  const id = await insertar('categorias', { ...d, salon_id: req.salonId });
  res.status(201).json(await porId('categorias', id, req.salonId));
});

r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await porId('categorias', id, req.salonId, 'Categoría');
  const d = limpio(validar(esquema.partial(), req.body));
  if (Object.keys(d).length) await col('categorias').updateOne({ _id: id }, { $set: d });
  res.json(await porId('categorias', id, req.salonId));
});

// Borrado físico: productos y tratamientos quedan sin categoría
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await porId('categorias', id, req.salonId, 'Categoría');
  await tx(async (s) => {
    const f = { salon_id: req.salonId, categoria_id: id };
    await col('productos').updateMany(f, { $set: { categoria_id: null } }, ses(s));
    await col('tratamientos').updateMany(f, { $set: { categoria_id: null } }, ses(s));
    await col('categorias').deleteOne({ _id: id }, ses(s));
  });
  res.json({ ok: true });
});

module.exports = r;
