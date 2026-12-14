const { Router } = require('express');
const { query } = require('../db');
const { validar, z, v, limpio, porId } = require('../util');
const { requiere } = require('../auth');

const r = Router();
const esquema = z.object({ nombre: v.txt(80), orden: z.coerce.number().int().optional(), activo: v.bool.optional() });

r.get('/', requiere('catalogo.ver'), async (req, res) => {
  res.json(await query('SELECT * FROM categorias WHERE salon_id = ? ORDER BY orden, nombre', [req.salonId]));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const d = limpio(validar(esquema, req.body));
  if (d.orden === undefined) {
    const [{ m }] = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS m FROM categorias WHERE salon_id = ?', [req.salonId]);
    d.orden = m;
  }
  const { insertId } = await query('INSERT INTO categorias SET ?', [{ ...d, salon_id: req.salonId }]);
  res.status(201).json(await porId(query, 'categorias', insertId, req.salonId));
});

r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await porId(query, 'categorias', id, req.salonId, 'Categoría');
  const d = limpio(validar(esquema.partial(), req.body));
  if (Object.keys(d).length) await query('UPDATE categorias SET ? WHERE id = ?', [d, id]);
  res.json(await porId(query, 'categorias', id, req.salonId));
});

// Borrado físico: productos y tratamientos quedan sin categoría (FK ON DELETE SET NULL)
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await porId(query, 'categorias', id, req.salonId, 'Categoría');
  await query('DELETE FROM categorias WHERE id = ?', [id]);
  res.json({ ok: true });
});

module.exports = r;
