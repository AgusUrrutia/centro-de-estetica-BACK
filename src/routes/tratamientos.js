// Tratamientos individuales y combos, con su receta (productos por atención) y composición.
const { Router } = require('express');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, limpio, porId, redondear } = require('../util');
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
async function validarRelaciones(q, salonId, id, tipo, items, incluye) {
  if (items?.length) {
    const ids = [...new Set(items.map((i) => i.producto_id))];
    if (ids.length !== items.length) throw new HttpError(400, 'Hay productos repetidos en la receta');
    const ok = await q('SELECT id FROM productos WHERE salon_id = ? AND activo = 1 AND id IN (?)', [salonId, ids]);
    if (ok.length !== ids.length) throw new HttpError(400, 'Algún producto de la receta no existe o está dado de baja');
  }
  if (incluye?.length) {
    if (tipo !== 'combo') throw new HttpError(400, 'Solo los combos incluyen otros tratamientos');
    const ids = [...new Set(incluye)];
    if (id && ids.includes(id)) throw new HttpError(400, 'Un combo no puede incluirse a sí mismo');
    const ok = await q("SELECT id FROM tratamientos WHERE salon_id = ? AND activo = 1 AND tipo = 'individual' AND id IN (?)", [salonId, ids]);
    if (ok.length !== ids.length) throw new HttpError(400, 'Los combos solo pueden incluir tratamientos individuales activos del salón');
  }
}

async function guardarRelaciones(q, id, items, incluye) {
  if (items) {
    await q('DELETE FROM tratamiento_productos WHERE tratamiento_id = ?', [id]);
    if (items.length) await q('INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ?', [items.map((i) => [id, i.producto_id, i.cantidad])]);
  }
  if (incluye) {
    await q('DELETE FROM combo_tratamientos WHERE combo_id = ?', [id]);
    const ids = [...new Set(incluye)];
    if (ids.length) await q('INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ?', [ids.map((x) => [id, x])]);
  }
}

async function responder(res, req, id, status = 200) {
  const cat = await cargarCatalogo(query, req.salonId);
  res.status(status).json(armar(cat.trat(id), cat, puede(req.usuario, 'costos.ver')));
}

// GET /tratamientos?activos=1&tipo=combo&categoria_id=&q=
r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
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
  const cat = await cargarCatalogo(query, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  res.json(armar(t, cat, puede(req.usuario, 'costos.ver')));
});

// GET /tratamientos/:id/receta → productos a precargar en el formulario "Registrar atención"
r.get('/:id/receta', requiere('atenciones.registrar'), async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  res.json(recetaExpandida(t, cat, puede(req.usuario, 'costos.ver')));
});

r.post('/', requiere('catalogo.editar'), async (req, res) => {
  const { items, incluye, ...d } = limpio(validar(esquemaAlta, req.body));
  d.tipo = d.tipo || 'individual';
  const id = await tx(async (q) => {
    if (d.categoria_id) await porId(q, 'categorias', d.categoria_id, req.salonId, 'Categoría');
    await validarRelaciones(q, req.salonId, null, d.tipo, items, incluye);
    if (d.orden === undefined) {
      const [{ m }] = await q('SELECT COALESCE(MAX(orden), 0) + 1 AS m FROM tratamientos WHERE salon_id = ?', [req.salonId]);
      d.orden = m;
    }
    const { insertId } = await q('INSERT INTO tratamientos SET ?', [{ ...d, salon_id: req.salonId }]);
    await guardarRelaciones(q, insertId, items, incluye);
    await auditar(q, req, 'crear', 'tratamiento', insertId, { ...d, items, incluye });
    return insertId;
  });
  await responder(res, req, id, 201);
});

// PUT /tratamientos/:id → items / incluye, si vienen, reemplazan la lista completa
r.put('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  const { items, incluye, ...d } = limpio(validar(esquemaEdicion, req.body));
  await tx(async (q) => {
    const antes = await porId(q, 'tratamientos', id, req.salonId, 'Tratamiento');
    const tipo = d.tipo || antes.tipo;
    if (d.categoria_id) await porId(q, 'categorias', d.categoria_id, req.salonId, 'Categoría');
    await validarRelaciones(q, req.salonId, id, tipo, items, incluye);
    if (Object.keys(d).length) await q('UPDATE tratamientos SET ? WHERE id = ?', [d, id]);
    // Pasar de combo a individual vacía la composición; un individual que forma parte de combos no puede pasar a combo
    if (tipo === 'individual' && antes.tipo === 'combo') await q('DELETE FROM combo_tratamientos WHERE combo_id = ?', [id]);
    if (tipo === 'combo' && antes.tipo === 'individual') await q('DELETE FROM combo_tratamientos WHERE tratamiento_id = ?', [id]);
    if (d.activo === 0) await q('DELETE FROM combo_tratamientos WHERE tratamiento_id = ?', [id]);
    await guardarRelaciones(q, id, items, incluye);
    if ('precio' in d && Number(d.precio) !== Number(antes.precio)) {
      await auditar(q, req, 'editar', 'tratamiento', id, { precio: { antes: antes.precio, despues: d.precio } });
    }
  });
  await responder(res, req, id);
});

r.post('/:id/duplicar', requiere('catalogo.editar'), async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
  const t = cat.trat(req.params.id);
  if (!t) throw new HttpError(404, 'Tratamiento no encontrado');
  const id = await tx(async (q) => {
    await q('UPDATE tratamientos SET orden = orden + 1 WHERE salon_id = ? AND orden > ?', [req.salonId, t.orden]);
    const { insertId } = await q('INSERT INTO tratamientos SET ?', [{
      salon_id: req.salonId, categoria_id: t.categoria_id, nombre: `${t.nombre} (copia)`, tipo: t.tipo, precio: t.precio,
      extra: t.extra, por_semana: t.por_semana, duracion_min: t.duracion_min, orden: t.orden + 1,
    }]);
    await guardarRelaciones(q, insertId, t.items, t.incluye);
    return insertId;
  });
  await responder(res, req, id, 201);
});

// DELETE /tratamientos/:id → baja lógica; se quita de los combos que lo incluían
r.delete('/:id', requiere('catalogo.editar'), async (req, res) => {
  const id = Number(req.params.id);
  await tx(async (q) => {
    await porId(q, 'tratamientos', id, req.salonId, 'Tratamiento');
    await q('UPDATE tratamientos SET activo = 0 WHERE id = ?', [id]);
    await q('DELETE FROM combo_tratamientos WHERE tratamiento_id = ?', [id]);
    await auditar(q, req, 'baja', 'tratamiento', id);
  });
  res.json({ ok: true });
});

// POST /tratamientos/aumentar-precios { porcentaje } → redondea según salones.redondeo
r.post('/aumentar-precios', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ porcentaje: v.pct }), req.body);
  const { affectedRows } = await tx(async (q) => {
    const [s] = await q('SELECT redondeo FROM salones WHERE id = ?', [req.salonId]);
    const rd = Number(s.redondeo) || 1;
    const r2 = await q(
      'UPDATE tratamientos SET precio = CEIL(precio * (1 + ? / 100) / ?) * ? WHERE salon_id = ? AND activo = 1 AND precio > 0',
      [d.porcentaje, rd, rd, req.salonId]);
    await auditar(q, req, 'aumentar_precios', 'tratamiento', null, d);
    return r2;
  });
  res.json({ ok: true, actualizados: affectedRows });
});

// POST /tratamientos/aplicar-sugeridos { ids?: [] } → precio = sugerido (todos los activos si no se pasan ids)
r.post('/aplicar-sugeridos', requiere('catalogo.editar'), async (req, res) => {
  const d = validar(z.object({ ids: z.array(v.id).optional() }), req.body);
  const n = await tx(async (q) => {
    const cat = await cargarCatalogo(q, req.salonId);
    const lista = cat.tratamientos.filter((t) => t.activo && (!d.ids || d.ids.includes(t.id)));
    for (const t of lista) await q('UPDATE tratamientos SET precio = ? WHERE id = ?', [cat.calc(t).sugerido, t.id]);
    await auditar(q, req, 'aplicar_sugeridos', 'tratamiento', null, { ids: lista.map((t) => t.id) });
    return lista.length;
  });
  res.json({ ok: true, actualizados: n });
});

module.exports = r;
module.exports.recetaExpandida = recetaExpandida;
