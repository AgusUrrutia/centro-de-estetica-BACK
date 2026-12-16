// Movimientos de stock fuera de atenciones y compras: consumo suelto, merma y ajuste por recuento.
const { Router } = require('express');
const { col, tx, ses, doc, mapaPorId } = require('../db');
const { HttpError, validar, z, v, paginado, redondear, diaSiguiente, nombreCompleto } = require('../util');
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
  const f = { salon_id: req.salonId };
  if (req.query.producto_id) f.producto_id = Number(req.query.producto_id);
  if (req.query.tipo) f.tipo = String(req.query.tipo);
  if (req.query.desde || req.query.hasta) {
    f.fecha = {};
    if (req.query.desde) f.fecha.$gte = String(req.query.desde);
    if (req.query.hasta) f.fecha.$lt = diaSiguiente(String(req.query.hasta));
  }
  const { limit, offset } = paginado(req.query);
  const movs = await col('movimientos_stock').find(f).sort({ fecha: -1, _id: -1 }).skip(offset).limit(limit).toArray();
  const [prods, usuarios] = await Promise.all([
    mapaPorId('productos', movs.map((m) => m.producto_id), { nombre: 1, medida: 1 }),
    mapaPorId('usuarios', movs.map((m) => m.usuario_id), { nombre: 1, apellido: 1 }),
  ]);
  const filas = movs.map((m) => ({
    ...doc(m), producto: prods.get(m.producto_id)?.nombre ?? null, medida: prods.get(m.producto_id)?.medida ?? null,
    usuario: nombreCompleto(usuarios.get(m.usuario_id)),
  }));
  if (!puede(req.usuario, 'costos.ver')) filas.forEach((f) => delete f.costo_unitario);
  res.json(filas);
});

// GET /stock/alertas → productos activos en o por debajo del mínimo
r.get('/alertas', requiere('stock.ver'), async (req, res) => {
  const lista = await col('productos').find(
    { salon_id: req.salonId, activo: 1, $expr: { $lte: ['$stock', '$stock_minimo'] } },
    { projection: { nombre: 1, categoria_id: 1, presentacion: 1, contenido: 1, medida: 1, stock: 1, stock_minimo: 1 } }).toArray();
  const cats = await mapaPorId('categorias', lista.map((p) => p.categoria_id), { nombre: 1 });
  res.json(lista
    .sort((a, b) => (a.stock - a.stock_minimo) - (b.stock - b.stock_minimo))
    .map(({ _id, categoria_id, ...p }) => ({
      id: _id, nombre: p.nombre, categoria: cats.get(categoria_id)?.nombre ?? null, presentacion: p.presentacion,
      contenido: p.contenido, medida: p.medida, stock: p.stock, stock_minimo: p.stock_minimo,
      stock_unidades: redondear(p.stock * p.contenido, 4),
    })));
});

async function salida(req, res, tipo, motivoDefault) {
  const d = validar(esquemaSalida, req.body);
  const mov = await tx(async (s) => moverStock(s, {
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
  const mov = await tx(async (s) => {
    const p = await col('productos').findOne({ _id: d.producto_id, salon_id: req.salonId }, ses(s, { projection: { stock: 1 } }));
    if (!p) throw new HttpError(404, 'Producto no encontrado');
    const delta = Math.round((d.stock_real - Number(p.stock)) * 10000) / 10000;
    if (delta === 0) return { producto_id: d.producto_id, stock: Number(p.stock), sin_cambios: true };
    const m = await moverStock(s, {
      salonId: req.salonId, productoId: d.producto_id, usuarioId: req.usuario.id, tipo: 'ajuste', envases: delta,
      motivo: d.motivo ?? 'Recuento físico',
    });
    await auditar(s, req, 'ajuste_stock', 'producto', d.producto_id, { antes: Number(p.stock), despues: d.stock_real });
    return m;
  });
  res.status(201).json(mov);
});

module.exports = r;
