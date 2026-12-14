// Compras de insumos: suman stock, actualizan el costo del envase y (opcional) registran el gasto.
const { Router } = require('express');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, hoy, paginado, redondear } = require('../util');
const { requiere } = require('../auth');
const { moverStock } = require('../services/stock');
const { auditar } = require('../services/auditoria');

const r = Router();
r.use(requiere('compras.gestionar'));

const esquema = z.object({
  fecha: v.fecha.optional(),
  proveedor: v.txtOpc(120),
  medio_pago: v.medioPago.optional(),
  notas: v.txtOpc(255),
  actualizar_costo: v.bool.optional(), // por defecto sí: productos.costo = costo_envase
  registrar_gasto: v.bool.optional(),  // por defecto sí: crea una fila en `gastos` (categoría "Insumos")
  items: z.array(z.object({ producto_id: v.id, envases: z.coerce.number().positive(), costo_envase: v.monto })).min(1, 'Cargá al menos un producto'),
});

async function detalle(id, salonId) {
  const [c] = await query(
    `SELECT c.*, CONCAT_WS(' ', u.nombre, u.apellido) AS usuario FROM compras c LEFT JOIN usuarios u ON u.id = c.usuario_id
     WHERE c.id = ? AND c.salon_id = ?`, [id, salonId]);
  if (!c) throw new HttpError(404, 'Compra no encontrada');
  c.items = await query(
    `SELECT ci.*, p.nombre AS producto, p.presentacion FROM compra_items ci JOIN productos p ON p.id = ci.producto_id
     WHERE ci.compra_id = ?`, [id]);
  return c;
}

// GET /compras?desde=&hasta=&limit=&offset=
r.get('/', async (req, res) => {
  const w = ['salon_id = ?'], p = [req.salonId];
  if (req.query.desde) { w.push('fecha >= ?'); p.push(req.query.desde); }
  if (req.query.hasta) { w.push('fecha <= ?'); p.push(req.query.hasta); }
  const { limit, offset } = paginado(req.query);
  res.json(await query(`SELECT * FROM compras WHERE ${w.join(' AND ')} ORDER BY fecha DESC, id DESC LIMIT ? OFFSET ?`, [...p, limit, offset]));
});

r.get('/:id', async (req, res) => res.json(await detalle(Number(req.params.id), req.salonId)));

r.post('/', async (req, res) => {
  const d = validar(esquema, req.body);
  const fecha = d.fecha ?? hoy();
  const total = redondear(d.items.reduce((a, i) => a + i.envases * i.costo_envase, 0));
  const id = await tx(async (q) => {
    const { insertId } = await q('INSERT INTO compras SET ?', [{
      salon_id: req.salonId, usuario_id: req.usuario.id, fecha, proveedor: d.proveedor ?? null, total,
      medio_pago: d.medio_pago ?? null, notas: d.notas ?? null,
    }]);
    for (const it of d.items) {
      await q('INSERT INTO compra_items (compra_id, producto_id, envases, costo_envase) VALUES (?, ?, ?, ?)', [insertId, it.producto_id, it.envases, it.costo_envase]);
      const [p] = await q('SELECT contenido FROM productos WHERE id = ? AND salon_id = ?', [it.producto_id, req.salonId]);
      if (!p) throw new HttpError(400, `El producto ${it.producto_id} no es de este salón`);
      await moverStock(q, {
        salonId: req.salonId, productoId: it.producto_id, usuarioId: req.usuario.id, tipo: 'compra', envases: it.envases,
        costoUnitario: it.costo_envase / (Number(p.contenido) || 1), compraId: insertId,
        motivo: `Compra #${insertId}${d.proveedor ? ' - ' + d.proveedor : ''}`,
      });
      if (d.actualizar_costo !== 0 && it.costo_envase > 0) await q('UPDATE productos SET costo = ? WHERE id = ?', [it.costo_envase, it.producto_id]);
    }
    if (d.registrar_gasto !== 0 && total > 0) {
      await q('INSERT INTO gastos SET ?', [{
        salon_id: req.salonId, usuario_id: req.usuario.id, compra_id: insertId, fecha, categoria: 'Insumos',
        detalle: `Compra #${insertId}${d.proveedor ? ' - ' + d.proveedor : ''}`, monto: total, medio_pago: d.medio_pago ?? 'efectivo',
      }]);
    }
    await auditar(q, req, 'crear', 'compra', insertId, { total, items: d.items.length });
    return insertId;
  });
  res.status(201).json(await detalle(id, req.salonId));
});

module.exports = r;
