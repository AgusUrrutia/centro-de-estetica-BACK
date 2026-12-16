// Compras de insumos: suman stock, actualizan el costo del envase y (opcional) registran el gasto.
const { Router } = require('express');
const { col, tx, ses, doc, insertar, cambios, siguienteId, mapaPorId } = require('../db');
const { HttpError, validar, z, v, hoy, paginado, redondear, nombreCompleto } = require('../util');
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
  const c0 = await col('compras').findOne({ _id: id, salon_id: salonId });
  if (!c0) throw new HttpError(404, 'Compra no encontrada');
  const u = c0.usuario_id ? await col('usuarios').findOne({ _id: c0.usuario_id }, { projection: { nombre: 1, apellido: 1 } }) : null;
  const prods = await mapaPorId('productos', (c0.items || []).map((i) => i.producto_id), { nombre: 1, presentacion: 1 });
  const c = { ...doc(c0), usuario: nombreCompleto(u) };
  c.items = (c0.items || []).map((i) => ({
    ...i, compra_id: c0._id, producto: prods.get(i.producto_id)?.nombre ?? null, presentacion: prods.get(i.producto_id)?.presentacion ?? null,
  }));
  return c;
}

// GET /compras?desde=&hasta=&limit=&offset=
r.get('/', async (req, res) => {
  const f = { salon_id: req.salonId };
  if (req.query.desde || req.query.hasta) {
    f.fecha = {};
    if (req.query.desde) f.fecha.$gte = String(req.query.desde);
    if (req.query.hasta) f.fecha.$lte = String(req.query.hasta);
  }
  const { limit, offset } = paginado(req.query);
  const lista = await col('compras').find(f, { projection: { items: 0 } }).sort({ fecha: -1, _id: -1 }).skip(offset).limit(limit).toArray();
  res.json(lista.map(doc));
});

r.get('/:id', async (req, res) => res.json(await detalle(Number(req.params.id), req.salonId)));

r.post('/', async (req, res) => {
  const d = validar(esquema, req.body);
  const fecha = d.fecha ?? hoy();
  const total = redondear(d.items.reduce((a, i) => a + i.envases * i.costo_envase, 0));
  // Validar los productos antes de escribir nada
  const ids = [...new Set(d.items.map((i) => i.producto_id))];
  const prods = await col('productos').find({ _id: { $in: ids }, salon_id: req.salonId }, { projection: { contenido: 1 } }).toArray();
  const contenido = new Map(prods.map((p) => [p._id, Number(p.contenido) || 1]));
  const ajeno = ids.find((x) => !contenido.has(x));
  if (ajeno) throw new HttpError(400, `El producto ${ajeno} no es de este salón`);

  const id = await tx(async (s) => {
    const items = [];
    for (const it of d.items) items.push({ id: await siguienteId('compra_items', s), producto_id: it.producto_id, envases: it.envases, costo_envase: it.costo_envase });
    const nueva = await insertar('compras', {
      salon_id: req.salonId, usuario_id: req.usuario.id, fecha, proveedor: d.proveedor ?? null, total,
      medio_pago: d.medio_pago ?? null, notas: d.notas ?? null, items,
    }, s);
    for (const it of d.items) {
      await moverStock(s, {
        salonId: req.salonId, productoId: it.producto_id, usuarioId: req.usuario.id, tipo: 'compra', envases: it.envases,
        costoUnitario: it.costo_envase / contenido.get(it.producto_id), compraId: nueva,
        motivo: `Compra #${nueva}${d.proveedor ? ' - ' + d.proveedor : ''}`,
      });
      if (d.actualizar_costo !== 0 && it.costo_envase > 0) {
        await col('productos').updateOne({ _id: it.producto_id }, { $set: cambios('productos', { costo: it.costo_envase }) }, ses(s));
      }
    }
    if (d.registrar_gasto !== 0 && total > 0) {
      await insertar('gastos', {
        salon_id: req.salonId, usuario_id: req.usuario.id, compra_id: nueva, fecha, categoria: 'Insumos',
        detalle: `Compra #${nueva}${d.proveedor ? ' - ' + d.proveedor : ''}`, monto: total, medio_pago: d.medio_pago ?? 'efectivo',
      }, s);
    }
    await auditar(s, req, 'crear', 'compra', nueva, { total, items: d.items.length });
    return nueva;
  });
  res.status(201).json(await detalle(id, req.salonId));
});

module.exports = r;
