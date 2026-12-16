// Productos / insumos. El stock NO se edita acá: usar /stock (consumo, merma, ajuste) o /compras.
const { Router } = require('express');
const { col, tx, ses, insertar, cambios, porId } = require('../db');
const { HttpError, validar, z, v, limpio, redondear } = require('../util');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { cargarCatalogo } = require('../services/costos');
const { moverStock } = require('../services/stock');
const { auditar } = require('../services/auditoria');

const r = Router();

const base = {
  categoria_id: v.idOpc,
  codigo: v.txtOpc(40),
  nombre: v.txt(150),
  presentacion: v.txt(40),
  contenido: z.coerce.number().positive('Debe ser mayor a 0').max(1e7),
  medida: v.txt(20),
  costo: v.monto,
  stock_minimo: v.cantidad,
  observaciones: v.txtOpc(255),
};
const esquemaAlta = z.object({ ...base, presentacion: base.presentacion.optional(), medida: base.medida.optional(),
  contenido: base.contenido.optional(), costo: base.costo.optional(), stock_minimo: base.stock_minimo.optional(),
  stock: v.cantidad.optional() }); // stock inicial en envases
const esquemaEdicion = z.object(base).partial().extend({ activo: v.bool.optional() });

const CAMPOS_COSTO = ['costo', 'costo_unidad'];

/** Arma la respuesta de un producto: costo por unidad, consumo semanal estimado y semanas que alcanza el stock. */
function armar(p, cat, consumo, verCostos) {
  const semana = consumo.get(p.id) || 0;
  const out = {
    ...p,
    costo_unidad: redondear(cat.costoUnidad(p), 4),
    stock_unidades: redondear(p.stock * p.contenido, 3),
    bajo_minimo: Number(p.stock) <= Number(p.stock_minimo),
    consumo_semanal: redondear(semana, 3),
    semanas_alcanza: semana > 0 ? redondear((p.stock * p.contenido) / semana, 1) : null,
    usado_en: cat.tratamientos.filter((t) => t.activo && t.items.some((i) => i.producto_id === p.id)).length,
  };
  if (!verCostos) for (const k of CAMPOS_COSTO) delete out[k];
  return out;
}

/** Quita un producto de todas las recetas del salón. Devuelve cuántos tratamientos tocó. */
async function quitarDeRecetas(s, salonId, productoId) {
  const r = await col('tratamientos').updateMany(
    { salon_id: salonId, 'items.producto_id': productoId }, { $pull: { items: { producto_id: productoId } } }, ses(s));
  return r.modifiedCount;
}

async function categoriaValida(s, categoriaId, salonId) {
  if (categoriaId) await porId('categorias', categoriaId, salonId, 'Categoría', s);
}

// GET /productos?activos=1&categoria_id=&q=
r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const consumo = cat.consumoSemanal();
  const activos = req.query.activos === '0' ? null : 1; // por defecto solo activos; ?activos=0 trae todos
  const texto = String(req.query.q || '').toLowerCase();
  const lista = cat.productos.filter((p) =>
    (activos == null || p.activo === 1) &&
    (!req.query.categoria_id || p.categoria_id === Number(req.query.categoria_id)) &&
    (!texto || `${p.nombre} ${p.categoria || ''} ${p.codigo || ''}`.toLowerCase().includes(texto)));
  res.json(lista.map((p) => armar(p, cat, consumo, puede(req.usuario, 'costos.ver'))));
});

r.get('/:id', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const p = cat.prod(req.params.id);
  if (!p) throw new HttpError(404, 'Producto no encontrado');
  res.json(armar(p, cat, cat.consumoSemanal(), puede(req.usuario, 'costos.ver')));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const { stock, ...d } = limpio(validar(esquemaAlta, req.body));
  await categoriaValida(null, d.categoria_id, req.salonId);
  if (d.codigo && (await col('productos').countDocuments({ salon_id: req.salonId, codigo: d.codigo }))) {
    throw new HttpError(409, 'Ya existe un producto con ese código');
  }
  const id = await tx(async (s) => {
    const nuevo = await insertar('productos', { ...d, salon_id: req.salonId, stock: 0 }, s);
    if (stock > 0) {
      await moverStock(s, { salonId: req.salonId, productoId: nuevo, usuarioId: req.usuario.id, tipo: 'inicial', envases: stock, motivo: 'Alta de producto' });
    }
    await auditar(s, req, 'crear', 'producto', nuevo, { ...d, stock });
    return nuevo;
  });
  const cat = await cargarCatalogo(null, req.salonId);
  res.status(201).json(armar(cat.prod(id), cat, cat.consumoSemanal(), true));
});

r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  const d = limpio(validar(esquemaEdicion, req.body));
  if ('stock' in (req.body || {})) throw new HttpError(400, 'El stock se modifica con /stock/ajuste, /stock/consumo o /compras');
  await tx(async (s) => {
    const antes = await porId('productos', id, req.salonId, 'Producto', s);
    await categoriaValida(s, d.categoria_id, req.salonId);
    if (Object.keys(d).length) await col('productos').updateOne({ _id: id }, { $set: cambios('productos', d) }, ses(s));
    if (d.activo === 0) await quitarDeRecetas(s, req.salonId, id);
    const cambiosCosto = ['costo', 'contenido'].filter((k) => k in d && Number(d[k]) !== Number(antes[k]));
    if (cambiosCosto.length) await auditar(s, req, 'editar', 'producto', id, Object.fromEntries(cambiosCosto.map((k) => [k, { antes: antes[k], despues: d[k] }])));
  });
  const cat = await cargarCatalogo(null, req.salonId);
  res.json(armar(cat.prod(id), cat, cat.consumoSemanal(), true));
});

// DELETE /productos/:id → baja lógica y se quita de las recetas (igual que delProd en el index.html)
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await tx(async (s) => {
    await porId('productos', id, req.salonId, 'Producto', s);
    await col('productos').updateOne({ _id: id }, { $set: cambios('productos', { activo: 0 }) }, ses(s));
    const quitados = await quitarDeRecetas(s, req.salonId, id);
    await auditar(s, req, 'baja', 'producto', id, { quitado_de_recetas: quitados });
  });
  res.json({ ok: true });
});

// POST /productos/ajustar-costos { porcentaje } → "Aumentar todos los costos %"
r.post('/ajustar-costos', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ porcentaje: v.pct }), req.body);
  const n = await tx(async (s) => {
    const lista = await col('productos').find({ salon_id: req.salonId, activo: 1 }, ses(s, { projection: { costo: 1 } })).toArray();
    // Redondeo a pesos (como ROUND() de MySQL), calculado acá para que sea exacto
    const ops = lista.map((p) => ({ updateOne: {
      filter: { _id: p._id }, update: { $set: cambios('productos', { costo: Math.round(redondear(p.costo * (1 + d.porcentaje / 100), 6)) }) },
    } }));
    if (ops.length) await col('productos').bulkWrite(ops, ses(s));
    await auditar(s, req, 'ajustar_costos', 'producto', null, d);
    return ops.length;
  });
  res.json({ ok: true, actualizados: n });
});

module.exports = r;
