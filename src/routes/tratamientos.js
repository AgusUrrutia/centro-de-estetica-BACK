// Tratamientos individuales y combos, con su receta (productos por atención) y composición.
const { Router } = require('express');
const { col, tx, ses, insertar, cambios, porId } = require('../db');
const { HttpError, validar, z, v, limpio, redondear } = require('../util');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { cargarCatalogo } = require('../services/costos');
const { auditar } = require('../services/auditoria');

const r = Router();

const base = {
  categoria_id: v.idOpc,
  codigo: v.txtOpc(40),
  nombre: v.txt(150),
  tipo: z.enum(['individual', 'combo']),
  precio: v.monto,
  extra: v.monto,
  por_semana: v.cantidad,
  duracion_min: z.preprocess((x) => (x === '' ? null : x), z.coerce.number().int().min(0).max(1440).nullable()).optional(),
  orden: z.coerce.number().int(),
  items: z.array(z.object({ producto_id: v.id, cantidad: v.cantidad })),
  incluye: z.array(v.id),
};
const esquemaEdicion = z.object(base).partial().extend({ activo: v.bool.optional() });
const esquemaAlta = esquemaEdicion.extend({ nombre: base.nombre });

/** Respuesta de un tratamiento. Sin permiso costos.ver no se exponen costos, receta valorizada ni márgenes. */
function armar(t, cat, verCostos) {
  const out = {
    id: t.id, codigo: t.codigo, categoria_id: t.categoria_id, categoria: t.categoria, nombre: t.nombre, tipo: t.tipo,
    precio: t.precio, por_semana: t.por_semana, duracion_min: t.duracion_min, activo: t.activo, orden: t.orden,
    items: t.items, incluye: t.incluye,
  };
  if (verCostos) {
    out.extra = t.extra;
    out.calculo = cat.calc(t);
    if (t.tipo === 'combo') {
      // "Si se hicieran por separado": suma de precios de los incluidos
      const sep = t.incluye.reduce((a, id) => a + (Number(cat.trat(id)?.precio) || 0), 0);
      out.precio_por_separado = sep;
      out.descuento_combo_pct = sep && t.precio ? redondear((1 - t.precio / sep) * 100, 1) : null;
    }
  }
  return out;
}

/** Productos que usa UNA atención, ya expandidos (combos incluidos). Lo usa el formulario de atención. */
function recetaExpandida(t, cat, verCostos) {
  return [...cat.usoDe(t)].map(([pid, cantidad]) => {
    const p = cat.prod(pid);
    const fila = { producto_id: pid, nombre: p.nombre, medida: p.medida, presentacion: p.presentacion, cantidad, stock: p.stock };
    if (verCostos) { fila.costo_unidad = redondear(cat.costoUnidad(p), 4); fila.costo = redondear(cantidad * cat.costoUnidad(p)); }
    return fila;
  });
}

/** Valida que productos e incluidos sean del salón; los combos solo incluyen individuales y no a sí mismos. */
async function validarRelaciones(s, salonId, id, tipo, items, incluye) {
  if (items?.length) {
    const ids = [...new Set(items.map((i) => i.producto_id))];
    if (ids.length !== items.length) throw new HttpError(400, 'Hay productos repetidos en la receta');
    const ok = await col('productos').countDocuments({ salon_id: salonId, activo: 1, _id: { $in: ids } }, ses(s));
    if (ok !== ids.length) throw new HttpError(400, 'Algún producto de la receta no existe o está dado de baja');
  }
  if (incluye?.length) {
    if (tipo !== 'combo') throw new HttpError(400, 'Solo los combos incluyen otros tratamientos');
    const ids = [...new Set(incluye)];
    if (id && ids.includes(id)) throw new HttpError(400, 'Un combo no puede incluirse a sí mismo');
    const ok = await col('tratamientos').countDocuments({ salon_id: salonId, activo: 1, tipo: 'individual', _id: { $in: ids } }, ses(s));
    if (ok !== ids.length) throw new HttpError(400, 'Los combos solo pueden incluir tratamientos individuales activos del salón');
  }
}

/** Receta y composición van embebidas en el tratamiento: { items: [{producto_id, cantidad}], incluye: [ids] }. */
function relaciones(items, incluye) {
  const d = {};
  if (items) d.items = items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad }));
  if (incluye) d.incluye = [...new Set(incluye)];
  return d;
}

/** Saca un tratamiento de todos los combos del salón que lo incluían. */
const quitarDeCombos = (s, salonId, id) =>
  col('tratamientos').updateMany({ salon_id: salonId, incluye: id }, { $pull: { incluye: id } }, ses(s));

async function responder(res, req, id, status = 200) {
  const cat = await cargarCatalogo(null, req.salonId);
  res.status(status).json(armar(cat.trat(id), cat, puede(req.usuario, 'costos.ver')));
}

// GET /tratamientos?activos=1&tipo=combo&categoria_id=&q=
r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const texto = String(req.query.q || '').toLowerCase();
  const lista = cat.tratamientos.filter((t) =>
    (req.query.activos === '0' || t.activo === 1) &&
    (!req.query.tipo || t.tipo === req.query.tipo) &&
    (!req.query.categoria_id || t.categoria_id === Number(req.query.categoria_id)) &&
    (!texto || `${t.nombre} ${t.categoria || ''}`.toLowerCase().includes(texto)));
  const ver = puede(req.usuario, 'costos.ver');
  res.json(lista.map((t) => armar(t, cat, ver)));
});

r.get('/:id', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  res.json(armar(t, cat, puede(req.usuario, 'costos.ver')));
});

// GET /tratamientos/:id/receta → productos a precargar en el formulario "Registrar atención"
r.get('/:id/receta', requiere('atenciones.registrar'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  res.json(recetaExpandida(t, cat, puede(req.usuario, 'costos.ver')));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const { items, incluye, ...d } = limpio(validar(esquemaAlta, req.body));
  d.tipo = d.tipo || 'individual';
  const id = await tx(async (s) => {
    if (d.categoria_id) await porId('categorias', d.categoria_id, req.salonId, 'Categoría', s);
    await validarRelaciones(s, req.salonId, null, d.tipo, items, incluye);
    if (d.orden === undefined) {
      const [ult] = await col('tratamientos').find({ salon_id: req.salonId }, ses(s)).sort({ orden: -1 }).limit(1).toArray();
      d.orden = (ult?.orden || 0) + 1;
    }
    const nuevo = await insertar('tratamientos', { ...d, ...relaciones(items, incluye), salon_id: req.salonId }, s);
    await auditar(s, req, 'crear', 'tratamiento', nuevo, { ...d, items, incluye });
    return nuevo;
  });
  await responder(res, req, id, 201);
});

// PUT /tratamientos/:id → items / incluye, si vienen, reemplazan la lista completa
r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  const { items, incluye, ...d } = limpio(validar(esquemaEdicion, req.body));
  await tx(async (s) => {
    const antes = await porId('tratamientos', id, req.salonId, 'Tratamiento', s);
    const tipo = d.tipo || antes.tipo;
    if (d.categoria_id) await porId('categorias', d.categoria_id, req.salonId, 'Categoría', s);
    await validarRelaciones(s, req.salonId, id, tipo, items, incluye);
    const set = { ...d, ...relaciones(items, incluye) };
    // Pasar de combo a individual vacía la composición
    if (tipo === 'individual' && antes.tipo === 'combo') set.incluye = [];
    await col('tratamientos').updateOne({ _id: id }, { $set: cambios('tratamientos', set) }, ses(s));
    // Un individual que pasa a combo, o que se da de baja, sale de los combos que lo incluían
    if ((tipo === 'combo' && antes.tipo === 'individual') || d.activo === 0) await quitarDeCombos(s, req.salonId, id);
    if ('precio' in d && Number(d.precio) !== Number(antes.precio)) {
      await auditar(s, req, 'editar', 'tratamiento', id, { precio: { antes: antes.precio, despues: d.precio } });
    }
  });
  await responder(res, req, id);
});

r.post('/:id/duplicar', requiere('catalogo.editar'), async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  const id = await tx(async (s) => {
    await col('tratamientos').updateMany({ salon_id: req.salonId, orden: { $gt: t.orden } }, { $inc: { orden: 1 } }, ses(s));
    return insertar('tratamientos', {
      salon_id: req.salonId, categoria_id: t.categoria_id, nombre: `${t.nombre} (copia)`, tipo: t.tipo, precio: t.precio,
      extra: t.extra, por_semana: t.por_semana, duracion_min: t.duracion_min, orden: t.orden + 1,
      ...relaciones(t.items, t.incluye),
    }, s);
  });
  await responder(res, req, id, 201);
});

// DELETE /tratamientos/:id → baja lógica; se quita de los combos que lo incluían
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await tx(async (s) => {
    await porId('tratamientos', id, req.salonId, 'Tratamiento', s);
    await col('tratamientos').updateOne({ _id: id }, { $set: cambios('tratamientos', { activo: 0 }) }, ses(s));
    await quitarDeCombos(s, req.salonId, id);
    await auditar(s, req, 'baja', 'tratamiento', id);
  });
  res.json({ ok: true });
});

// POST /tratamientos/aumentar-precios { porcentaje } → redondea según salones.redondeo
r.post('/aumentar-precios', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ porcentaje: v.pct }), req.body);
  const n = await tx(async (s) => {
    const salon = await col('salones').findOne({ _id: req.salonId }, ses(s, { projection: { redondeo: 1 } }));
    const rd = Number(salon.redondeo) || 1;
    const lista = await col('tratamientos').find({ salon_id: req.salonId, activo: 1, precio: { $gt: 0 } }, ses(s, { projection: { precio: 1 } })).toArray();
    // Redondeo hacia arriba al múltiplo de `redondeo` (redondear() evita que 11000.000000002 suba un escalón de más)
    const ops = lista.map((t) => ({ updateOne: {
      filter: { _id: t._id },
      update: { $set: cambios('tratamientos', { precio: Math.ceil(redondear((t.precio * (1 + d.porcentaje / 100)) / rd, 6)) * rd }) },
    } }));
    if (ops.length) await col('tratamientos').bulkWrite(ops, ses(s));
    await auditar(s, req, 'aumentar_precios', 'tratamiento', null, d);
    return ops.length;
  });
  res.json({ ok: true, actualizados: n });
});

// POST /tratamientos/aplicar-sugeridos { ids?: [] } → precio = sugerido (todos los activos si no se pasan ids)
r.post('/aplicar-sugeridos', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ ids: z.array(v.id).optional() }), req.body);
  const n = await tx(async (s) => {
    const cat = await cargarCatalogo(s, req.salonId);
    const lista = cat.tratamientos.filter((t) => t.activo && (!d.ids || d.ids.includes(t.id)));
    const ops = lista.map((t) => ({ updateOne: { filter: { _id: t.id }, update: { $set: cambios('tratamientos', { precio: cat.calc(t).sugerido }) } } }));
    if (ops.length) await col('tratamientos').bulkWrite(ops, ses(s));
    await auditar(s, req, 'aplicar_sugeridos', 'tratamiento', null, { ids: lista.map((t) => t.id) });
    return lista.length;
  });
  res.json({ ok: true, actualizados: n });
});

module.exports = r;
module.exports.recetaExpandida = recetaExpandida;
