// Movimientos de stock fuera de atenciones y compras: consumo suelto, merma y ajuste por recuento.
const { Router } = require('express');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, paginado } = require('../util');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { moverStock } = require('../services/stock');
const { auditar } = require('../services/auditoria');

const r = Router();

// Cantidad en la medida del producto (usos, ml...) o en envases: mandar una de las dos
const esquemaSalida = z.object({
  producto_id: v.id,
  cantidad: z.coerce.number().positive().optional(),
  envases: z.coerce.number().positive().optional(),
  motivo: v.txtOpc(200),
}).refine((d) => (d.cantidad != null) !== (d.envases != null), { message: 'Indicá cantidad o envases (uno solo)' });

// GET /stock/movimientos?producto_id=&tipo=&desde=&hasta=&limit=&offset=
r.get('/movimientos', requiere('stock.ver'), async (req, res) => {
  const w = ['m.salon_id = ?'], p = [req.salonId];
  if (req.query.producto_id) { w.push('m.producto_id = ?'); p.push(Number(req.query.producto_id)); }
  if (req.query.tipo) { w.push('m.tipo = ?'); p.push(String(req.query.tipo)); }
  if (req.query.desde) { w.push('m.fecha >= ?'); p.push(req.query.desde); }
  if (req.query.hasta) { w.push('m.fecha < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(req.query.hasta); }
  const { limit, offset } = paginado(req.query);
  const filas = await query(
    `SELECT m.*, pr.nombre AS producto, pr.medida, CONCAT_WS(' ', u.nombre, u.apellido) AS usuario
     FROM movimientos_stock m
     JOIN productos pr ON pr.id = m.producto_id
     LEFT JOIN usuarios u ON u.id = m.usuario_id
     WHERE ${w.join(' AND ')} ORDER BY m.fecha DESC, m.id DESC LIMIT ? OFFSET ?`, [...p, limit, offset]);
  if (!puede(req.usuario, 'costos.ver')) filas.forEach((f) => delete f.costo_unitario);
  res.json(filas);
});

// GET /stock/alertas → productos activos en o por debajo del mínimo
r.get('/alertas', requiere('stock.ver'), async (req, res) => {
  res.json(await query(
    `SELECT id, nombre, categoria, presentacion, contenido, medida, stock, stock_minimo, stock_unidades
     FROM v_productos WHERE salon_id = ? AND activo = 1 AND stock <= stock_minimo ORDER BY stock - stock_minimo`, [req.salonId]));
});

async function salida(req, res, tipo, motivoDefault) {
  const d = validar(esquemaSalida, req.body);
  const mov = await tx(async (q) => moverStock(q, {
    salonId: req.salonId, productoId: d.producto_id, usuarioId: req.usuario.id, tipo,
    cantidad: d.cantidad != null ? -d.cantidad : undefined, envases: d.envases != null ? -d.envases : undefined,
    motivo: d.motivo ?? motivoDefault,
  }));
  res.status(201).json(mov);
}

// POST /stock/consumo { producto_id, cantidad | envases, motivo? } → uso suelto (ej. "abrí un alcohol nuevo")
r.post('/consumo', requiere('stock.consumir'), (req, res) => salida(req, res, 'consumo', 'Consumo suelto'));

// POST /stock/merma { producto_id, cantidad | envases, motivo } → vencido, roto, derramado
r.post('/merma', requiere('stock.consumir'), (req, res) => salida(req, res, 'merma', 'Merma'));

// POST /stock/ajuste { producto_id, stock_real (en envases), motivo? } → recuento físico
r.post('/ajuste', requiere('stock.ajustar'), async (req, res) => {
  const d = validar(z.object({ producto_id: v.id, stock_real: v.cantidad, motivo: v.txtOpc(200) }), req.body);
  const mov = await tx(async (q) => {
    const [p] = await q('SELECT stock FROM productos WHERE id = ? AND salon_id = ?', [d.producto_id, req.salonId]);
    if (!p) throw new HttpError(404, 'Producto no encontrado');
    const delta = Math.round((d.stock_real - Number(p.stock)) * 10000) / 10000;
    if (delta === 0) return { producto_id: d.producto_id, stock: Number(p.stock), sin_cambios: true };
    const m = await moverStock(q, {
      salonId: req.salonId, productoId: d.producto_id, usuarioId: req.usuario.id, tipo: 'ajuste', envases: delta,
      motivo: d.motivo ?? 'Recuento físico',
    });
    await auditar(q, req, 'ajuste_stock', 'producto', d.producto_id, { antes: Number(p.stock), despues: d.stock_real });
    return m;
  });
  res.status(201).json(mov);
});

module.exports = r;
