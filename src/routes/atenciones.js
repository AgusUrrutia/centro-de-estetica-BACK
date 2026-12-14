// Atenciones = servicios realizados. Al registrar una, en UNA transacción:
//   1) se guardan snapshots de precio, costo de insumos y comisión,
//   2) se guarda el material usado (receta precargada o lo que corrigió la empleada),
//   3) se descuenta el stock escribiendo movimientos_stock tipo 'consumo'.
// No se editan: se anulan (movimientos inversos) y se vuelven a cargar.
const { Router } = require('express');
const { query, tx } = require('../db');
const { HttpError, validar, z, v, porId, redondear, paginado } = require('../util');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { cargarCatalogo } = require('../services/costos');
const { moverStock } = require('../services/stock');
const { auditar } = require('../services/auditoria');

const r = Router();

const esquemaAlta = z.object({
  tratamiento_id: v.id,
  usuario_id: v.idOpc,       // solo con atenciones.ver_todas; si no, siempre el usuario logueado
  cliente_id: v.idOpc,
  turno_id: v.idOpc,
  fecha: v.fechaHora.optional(), // por defecto, ahora
  descuento: v.monto.optional(),
  precio_cobrado: v.monto.optional(), // por defecto precio de lista - descuento
  medio_pago: v.medioPago.optional(),
  notas: v.txtOpc(255),
  // Material realmente usado. Si no viene, se usa la receta del tratamiento (GET /tratamientos/:id/receta).
  productos: z.array(z.object({ producto_id: v.id, cantidad: v.cantidad })).optional(),
});

const CAMPOS_COSTO = ['costo_insumos'];
const ocultarCostos = (a, req) => {
  if (!puede(req.usuario, 'costos.ver')) for (const k of CAMPOS_COSTO) delete a[k];
  return a;
};

async function detalle(id, req) {
  const [a] = await query(
    `SELECT a.*, t.nombre AS tratamiento, t.tipo AS tratamiento_tipo,
            CONCAT_WS(' ', u.nombre, u.apellido) AS empleado, CONCAT_WS(' ', c.nombre, c.apellido) AS cliente
     FROM atenciones a
     JOIN tratamientos t ON t.id = a.tratamiento_id
     JOIN usuarios u ON u.id = a.usuario_id
     LEFT JOIN clientes c ON c.id = a.cliente_id
     WHERE a.id = ? AND a.salon_id = ?`, [id, req.salonId]);
  if (!a) throw new HttpError(404, 'Atención no encontrada');
  if (!puede(req.usuario, 'atenciones.ver_todas') && a.usuario_id !== req.usuario.id) throw new HttpError(404, 'Atención no encontrada');
  a.productos = await query(
    `SELECT ap.producto_id, p.nombre, p.medida, ap.cantidad, ap.costo_unitario
     FROM atencion_productos ap JOIN productos p ON p.id = ap.producto_id WHERE ap.atencion_id = ?`, [id]);
  if (!puede(req.usuario, 'costos.ver')) a.productos.forEach((p) => delete p.costo_unitario);
  return ocultarCostos(a, req);
}

// GET /atenciones?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&usuario_id=&cliente_id=&tratamiento_id=&estado=&limit=&offset=
r.get('/', requiere('atenciones.registrar'), async (req, res) => {
  const w = ['a.salon_id = ?'], p = [req.salonId];
  const usuarioId = puede(req.usuario, 'atenciones.ver_todas') ? req.query.usuario_id : req.usuario.id;
  if (usuarioId) { w.push('a.usuario_id = ?'); p.push(Number(usuarioId)); }
  if (req.query.desde) { w.push('a.fecha >= ?'); p.push(req.query.desde); }
  if (req.query.hasta) { w.push('a.fecha < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(req.query.hasta); }
  if (req.query.cliente_id) { w.push('a.cliente_id = ?'); p.push(Number(req.query.cliente_id)); }
  if (req.query.tratamiento_id) { w.push('a.tratamiento_id = ?'); p.push(Number(req.query.tratamiento_id)); }
  if (req.query.estado) { w.push('a.estado = ?'); p.push(String(req.query.estado)); }
  const { limit, offset } = paginado(req.query);
  const filas = await query(
    `SELECT a.*, t.nombre AS tratamiento, CONCAT_WS(' ', u.nombre, u.apellido) AS empleado,
            CONCAT_WS(' ', c.nombre, c.apellido) AS cliente
     FROM atenciones a
     JOIN tratamientos t ON t.id = a.tratamiento_id
     JOIN usuarios u ON u.id = a.usuario_id
     LEFT JOIN clientes c ON c.id = a.cliente_id
     WHERE ${w.join(' AND ')} ORDER BY a.fecha DESC, a.id DESC LIMIT ? OFFSET ?`, [...p, limit, offset]);
  res.json(filas.map((a) => ocultarCostos(a, req)));
});

r.get('/:id', requiere('atenciones.registrar'), async (req, res) => res.json(await detalle(Number(req.params.id), req)));

r.post('/', requiere('atenciones.registrar'), async (req, res) => {
  const d = validar(esquemaAlta, req.body);
  const usuarioId = d.usuario_id && puede(req.usuario, 'atenciones.ver_todas') ? d.usuario_id : req.usuario.id;

  const { id, avisos } = await tx(async (q) => {
    const cat = await cargarCatalogo(q, req.salonId);
    const t = cat.trat(d.tratamiento_id);
    if (!t || !t.activo) throw new HttpError(404, 'Tratamiento no encontrado o dado de baja');
    const [emp] = await q('SELECT id, comision_pct FROM usuarios WHERE id = ? AND salon_id = ? AND activo = 1', [usuarioId, req.salonId]);
    if (!emp) throw new HttpError(400, 'La empleada indicada no existe o está inactiva');
    if (d.cliente_id) await porId(q, 'clientes', d.cliente_id, req.salonId, 'Cliente');
    if (d.turno_id) await porId(q, 'turnos', d.turno_id, req.salonId, 'Turno');

    // Material usado: lo que mandó la empleada o la receta
    let usos;
    if (d.productos) {
      usos = new Map();
      for (const it of d.productos) {
        const p = cat.prod(it.producto_id);
        if (!p) throw new HttpError(400, `El producto ${it.producto_id} no es de este salón`);
        if (it.cantidad > 0) usos.set(p.id, (usos.get(p.id) || 0) + it.cantidad);
      }
    } else {
      usos = cat.usoDe(t);
    }

    let costo = cat.extraDe(t);
    const lineas = [...usos].filter(([, c]) => c > 0).map(([pid, c]) => {
      const cu = cat.costoUnidad(cat.prod(pid));
      costo += c * cu;
      return [pid, c, redondear(cu, 4)];
    });

    const precioLista = Number(t.precio) || 0;
    const descuento = d.descuento ?? 0;
    const cobrado = d.precio_cobrado ?? Math.max(0, precioLista - descuento);
    const comision = redondear((cobrado * (Number(emp.comision_pct) || 0)) / 100);

    const { insertId } = await q(
      `INSERT INTO atenciones (salon_id, usuario_id, tratamiento_id, cliente_id, turno_id, fecha, precio_lista, descuento,
         precio_cobrado, medio_pago, costo_insumos, comision_monto, notas)
       VALUES (?, ?, ?, ?, ?, COALESCE(?, NOW()), ?, ?, ?, ?, ?, ?, ?)`,
      [req.salonId, usuarioId, t.id, d.cliente_id ?? null, d.turno_id ?? null, d.fecha ?? null, precioLista, descuento,
        cobrado, d.medio_pago ?? null, redondear(costo), comision, d.notas ?? null]);

    const avisos = [];
    if (lineas.length) {
      await q('INSERT INTO atencion_productos (atencion_id, producto_id, cantidad, costo_unitario) VALUES ?', [lineas.map((l) => [insertId, ...l])]);
      for (const [pid, c, cu] of lineas) {
        const m = await moverStock(q, {
          salonId: req.salonId, productoId: pid, usuarioId: req.usuario.id, tipo: 'consumo', cantidad: -c,
          costoUnitario: cu, atencionId: insertId, motivo: `Atención #${insertId}: ${t.nombre}`,
        });
        if (m.stock < 0) avisos.push(`Stock negativo de "${m.nombre}" (${m.stock} envases): revisá el stock cargado`);
        else if (m.stock <= Number(cat.prod(pid).stock_minimo)) avisos.push(`"${m.nombre}" quedó en el mínimo o por debajo`);
      }
    }
    if (d.turno_id) await q("UPDATE turnos SET estado = 'atendido' WHERE id = ?", [d.turno_id]);
    return { id: insertId, avisos };
  });
  res.status(201).json({ ...(await detalle(id, req)), avisos });
});

// POST /atenciones/:id/anular { motivo } → devuelve el material al stock
r.post('/:id/anular', requiere('atenciones.anular'), async (req, res) => {
  const id = Number(req.params.id);
  const d = validar(z.object({ motivo: v.txtOpc(200) }), req.body);
  await tx(async (q) => {
    const [a] = await q('SELECT * FROM atenciones WHERE id = ? AND salon_id = ? FOR UPDATE', [id, req.salonId]);
    if (!a) throw new HttpError(404, 'Atención no encontrada');
    if (a.estado === 'anulada') throw new HttpError(409, 'La atención ya estaba anulada');
    await q("UPDATE atenciones SET estado = 'anulada', anulada_por = ?, anulada_en = NOW() WHERE id = ?", [req.usuario.id, id]);
    const lineas = await q('SELECT producto_id, cantidad, costo_unitario FROM atencion_productos WHERE atencion_id = ?', [id]);
    for (const l of lineas) {
      await moverStock(q, {
        salonId: req.salonId, productoId: l.producto_id, usuarioId: req.usuario.id, tipo: 'ajuste', cantidad: Number(l.cantidad),
        costoUnitario: l.costo_unitario, atencionId: id, motivo: `Anulación atención #${id}${d.motivo ? ': ' + d.motivo : ''}`,
      });
    }
    await auditar(q, req, 'anular', 'atencion', id, { motivo: d.motivo ?? null });
  });
  res.json(await detalle(id, req));
});

module.exports = r;
