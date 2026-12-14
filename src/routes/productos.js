// Productos / insumos. El stock NO se edita acá: usar /stock (consumo, merma, ajuste) o /compras.
const { Router } = require('express');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, limpio, porId, redondear } = require('../util');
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

async function categoriaValida(q, categoriaId, salonId) {
  if (categoriaId) await porId(q, 'categorias', categoriaId, salonId, 'Categoría');
}

// GET /productos?activos=1&categoria_id=&q=
r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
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
  const cat = await cargarCatalogo(query, req.salonId);
  const p = cat.prod(req.params.id);
  if (!p) throw new HttpError(404, 'Producto no encontrado');
  res.json(armar(p, cat, cat.consumoSemanal(), puede(req.usuario, 'costos.ver')));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const { stock, ...d } = limpio(validar(esquemaAlta, req.body));
  const id = await tx(async (q) => {
    await categoriaValida(q, d.categoria_id, req.salonId);
    const { insertId } = await q('INSERT INTO productos SET ?', [{ ...d, salon_id: req.salonId, stock: 0 }]);
    if (stock > 0) {
      await moverStock(q, { salonId: req.salonId, productoId: insertId, usuarioId: req.usuario.id, tipo: 'inicial', envases: stock, motivo: 'Alta de producto' });
    }
    await auditar(q, req, 'crear', 'producto', insertId, { ...d, stock });
    return insertId;
  });
  const cat = await cargarCatalogo(query, req.salonId);
  res.status(201).json(armar(cat.prod(id), cat, cat.consumoSemanal(), true));
});

r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  const d = limpio(validar(esquemaEdicion, req.body));
  if ('stock' in (req.body || {})) throw new HttpError(400, 'El stock se modifica con /stock/ajuste, /stock/consumo o /compras');
  await tx(async (q) => {
    const antes = await porId(q, 'productos', id, req.salonId, 'Producto');
    await categoriaValida(q, d.categoria_id, req.salonId);
    if (Object.keys(d).length) await q('UPDATE productos SET ? WHERE id = ?', [d, id]);
    if (d.activo === 0) await q('DELETE FROM tratamiento_productos WHERE producto_id = ?', [id]);
    const cambiosCosto = ['costo', 'contenido'].filter((k) => k in d && Number(d[k]) !== Number(antes[k]));
    if (cambiosCosto.length) await auditar(q, req, 'editar', 'producto', id, Object.fromEntries(cambiosCosto.map((k) => [k, { antes: antes[k], despues: d[k] }])));
  });
  const cat = await cargarCatalogo(query, req.salonId);
  res.json(armar(cat.prod(id), cat, cat.consumoSemanal(), true));
});

// DELETE /productos/:id → baja lógica y se quita de las recetas (igual que delProd en el index.html)
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await tx(async (q) => {
    await porId(q, 'productos', id, req.salonId, 'Producto');
    await q('UPDATE productos SET activo = 0 WHERE id = ?', [id]);
    const { affectedRows } = await q('DELETE FROM tratamiento_productos WHERE producto_id = ?', [id]);
    await auditar(q, req, 'baja', 'producto', id, { quitado_de_recetas: affectedRows });
  });
  res.json({ ok: true });
});

// POST /productos/ajustar-costos { porcentaje } → "Aumentar todos los costos %"
r.post('/ajustar-costos', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ porcentaje: v.pct }), req.body);
  const { affectedRows } = await tx(async (q) => {
    const r2 = await q('UPDATE productos SET costo = ROUND(costo * (1 + ? / 100)) WHERE salon_id = ? AND activo = 1', [d.porcentaje, req.salonId]);
    await auditar(q, req, 'ajustar_costos', 'producto', null, d);
    return r2;
  });
  res.json({ ok: true, actualizados: affectedRows });
});

module.exports = r;
