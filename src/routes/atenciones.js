// Atenciones = servicios realizados. Al registrar una, en UNA transacción:
//   1) se guardan snapshots de precio, costo de insumos y comisión,
//   2) se guarda el material usado (receta precargada o lo que corrigió la empleada),
//   3) se descuenta el stock escribiendo movimientos_stock tipo 'consumo'.
// No se editan: se anulan (movimientos inversos) y se vuelven a cargar.
const { Router } = require('express');
const { col, tx, ses, doc, insertar, porId, mapaPorId } = require('../db');
const { HttpError, validar, z, v, redondear, paginado, ahora, diaSiguiente, nombreCompleto } = require('../util');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { cargarCatalogo } = require('../services/costos');
const { moverStock } = require('../services/stock');
const { auditar } = require('../services/auditoria');
const { sincronizarTurno } = require('../services/agenda');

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

/** Agrega nombres de tratamiento, empleada y cliente (lo que antes eran JOINs). */
async function conNombres(lista) {
  const [ts, us, cs] = await Promise.all([
    mapaPorId('tratamientos', lista.map((a) => a.tratamiento_id), { nombre: 1, tipo: 1 }),
    mapaPorId('usuarios', lista.map((a) => a.usuario_id), { nombre: 1, apellido: 1 }),
    mapaPorId('clientes', lista.map((a) => a.cliente_id), { nombre: 1, apellido: 1 }),
  ]);
  return lista.map((a) => {
    const { productos, ...resto } = doc(a);
    return {
      ...resto,
      tratamiento: ts.get(a.tratamiento_id)?.nombre ?? null,
      tratamiento_tipo: ts.get(a.tratamiento_id)?.tipo ?? null,
      empleado: nombreCompleto(us.get(a.usuario_id)),
      cliente: nombreCompleto(cs.get(a.cliente_id)),
      _productos: productos || [],
    };
  });
}

async function detalle(id, req) {
  const a0 = await col('atenciones').findOne({ _id: id, salon_id: req.salonId });
  if (!a0) throw new HttpError(404, 'Atención no encontrada');
  if (!puede(req.usuario, 'atenciones.ver_todas') && a0.usuario_id !== req.usuario.id) throw new HttpError(404, 'Atención no encontrada');
  const [{ _productos, ...a }] = await conNombres([a0]);
  const prods = await mapaPorId('productos', _productos.map((p) => p.producto_id), { nombre: 1, medida: 1 });
  a.productos = _productos.map((p) => ({
    producto_id: p.producto_id, nombre: prods.get(p.producto_id)?.nombre ?? null, medida: prods.get(p.producto_id)?.medida ?? null,
    cantidad: p.cantidad, costo_unitario: p.costo_unitario,
  }));
  if (!puede(req.usuario, 'costos.ver')) a.productos.forEach((p) => delete p.costo_unitario);
  return ocultarCostos(a, req);
}

// GET /atenciones?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&usuario_id=&cliente_id=&tratamiento_id=&estado=&limit=&offset=
r.get('/', requiere('atenciones.registrar'), async (req, res) => {
  const f = { salon_id: req.salonId };
  const usuarioId = puede(req.usuario, 'atenciones.ver_todas') ? req.query.usuario_id : req.usuario.id;
  if (usuarioId) f.usuario_id = Number(usuarioId);
  if (req.query.desde || req.query.hasta) {
    f.fecha = {};
    if (req.query.desde) f.fecha.$gte = String(req.query.desde);
    if (req.query.hasta) f.fecha.$lt = diaSiguiente(String(req.query.hasta));
  }
  if (req.query.cliente_id) f.cliente_id = Number(req.query.cliente_id);
  if (req.query.tratamiento_id) f.tratamiento_id = Number(req.query.tratamiento_id);
  if (req.query.estado) f.estado = String(req.query.estado);
  const { limit, offset } = paginado(req.query);
  const filas = await col('atenciones').find(f).sort({ fecha: -1, _id: -1 }).skip(offset).limit(limit).toArray();
  res.json((await conNombres(filas)).map(({ _productos, tratamiento_tipo, ...a }) => ocultarCostos(a, req)));
});

r.get('/:id', requiere('atenciones.registrar'), async (req, res) => res.json(await detalle(Number(req.params.id), req)));

r.post('/', requiere('atenciones.registrar'), async (req, res) => {
  const d = validar(esquemaAlta, req.body);
  const usuarioId = d.usuario_id && puede(req.usuario, 'atenciones.ver_todas') ? d.usuario_id : req.usuario.id;

  let turnoPrevio = null; // estado del turno antes de marcarlo atendido (para revertir si falla)
  const { id, avisos } = await tx(async (s) => {
    const cat = await cargarCatalogo(s, req.salonId);
    const t = cat.trat(d.tratamiento_id);
    if (!t || !t.activo) throw new HttpError(404, 'Tratamiento no encontrado o dado de baja');
    const emp = await col('usuarios').findOne({ _id: usuarioId, salon_id: req.salonId, activo: 1 }, ses(s, { projection: { comision_pct: 1 } }));
    if (!emp) throw new HttpError(400, 'La empleada indicada no existe o está inactiva');
    if (d.cliente_id) await porId('clientes', d.cliente_id, req.salonId, 'Cliente', s);
    if (d.turno_id) {
      // Se "toma" el turno de forma atómica: un turno da lugar a UNA sola atención, y no se registran cancelados ni ausentes
      const tu = await col('turnos').findOneAndUpdate(
        { _id: d.turno_id, salon_id: req.salonId, estado: { $in: ['reservado', 'confirmado'] } },
        { $set: { estado: 'atendido' } }, ses(s, { returnDocument: 'before', projection: { estado: 1 } }),
      );
      if (!tu) {
        const x = await col('turnos').findOne({ _id: d.turno_id, salon_id: req.salonId }, ses(s, { projection: { estado: 1 } }));
        throw x ? new HttpError(409, x.estado === 'atendido' ? 'Ese turno ya tiene su atención registrada' : `Ese turno está "${x.estado}": no se puede registrar su atención`)
          : new HttpError(404, 'Turno no encontrado');
      }
      turnoPrevio = tu.estado;
    }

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
    // Cantidades a 4 decimales; lo que redondea a cero no se descuenta (evita un 400 de moverStock)
    const lineas = [...usos].map(([pid, c]) => [pid, redondear(c, 4)]).filter(([, c]) => c > 0).map(([pid, c]) => {
      const cu = cat.costoUnidad(cat.prod(pid));
      costo += c * cu;
      return { producto_id: pid, cantidad: c, costo_unitario: redondear(cu, 4) };
    });

    const precioLista = Number(t.precio) || 0;
    const descuento = d.descuento ?? 0;
    const cobrado = d.precio_cobrado ?? Math.max(0, precioLista - descuento);
    const comision = redondear((cobrado * (Number(emp.comision_pct) || 0)) / 100);

    // El material usado va embebido en la atención (snapshot de cantidad y costo por unidad)
    const nuevo = await insertar('atenciones', {
      salon_id: req.salonId, usuario_id: usuarioId, tratamiento_id: t.id, cliente_id: d.cliente_id ?? null,
      turno_id: d.turno_id ?? null, fecha: d.fecha ?? ahora(), precio_lista: precioLista, descuento,
      precio_cobrado: cobrado, medio_pago: d.medio_pago ?? null, costo_insumos: redondear(costo), comision_monto: comision,
      estado: 'registrada', notas: d.notas ?? null, anulada_por: null, anulada_en: null, productos: lineas,
    }, s);

    const avisos = [];
    for (const l of lineas) {
      const m = await moverStock(s, {
        salonId: req.salonId, productoId: l.producto_id, usuarioId: req.usuario.id, tipo: 'consumo', cantidad: -l.cantidad,
        costoUnitario: l.costo_unitario, atencionId: nuevo, motivo: `Atención #${nuevo}: ${t.nombre}`,
      });
      if (m.stock < 0) avisos.push(`Stock negativo de "${m.nombre}" (${m.stock} envases): revisá el stock cargado`);
      else if (m.stock <= Number(cat.prod(l.producto_id).stock_minimo)) avisos.push(`"${m.nombre}" quedó en el mínimo o por debajo`);
    }
    return { id: nuevo, avisos };
  }).catch(async (e) => {
    // Sin transacción (Mongo local), si algo falló después de tomar el turno, se devuelve a su estado
    if (turnoPrevio) await col('turnos').updateOne({ _id: d.turno_id, estado: 'atendido' }, { $set: { estado: turnoPrevio } });
    throw e;
  });
  if (d.turno_id) await sincronizarTurno(d.turno_id); // el evento de Google pasa a "Atendido"
  res.status(201).json({ ...(await detalle(id, req)), avisos });
});

// POST /atenciones/:id/anular { motivo } → devuelve el material al stock
r.post('/:id/anular', requiere('atenciones.anular'), async (req, res) => {
  const id = Number(req.params.id);
  const d = validar(z.object({ motivo: v.txtOpc(200) }), req.body);
  await tx(async (s) => {
    // Marcar como anulada solo si estaba registrada: es atómico, así dos anulaciones a la vez no devuelven el stock dos veces
    const a = await col('atenciones').findOneAndUpdate(
      { _id: id, salon_id: req.salonId, estado: 'registrada' },
      { $set: { estado: 'anulada', anulada_por: req.usuario.id, anulada_en: ahora() } },
      ses(s, { returnDocument: 'after' }),
    );
    if (!a) {
      const existe = await col('atenciones').countDocuments({ _id: id, salon_id: req.salonId }, ses(s));
      throw existe ? new HttpError(409, 'La atención ya estaba anulada') : new HttpError(404, 'Atención no encontrada');
    }
    for (const l of a.productos || []) {
      await moverStock(s, {
        salonId: req.salonId, productoId: l.producto_id, usuarioId: req.usuario.id, tipo: 'ajuste', cantidad: Number(l.cantidad),
        costoUnitario: l.costo_unitario, atencionId: id, motivo: `Anulación atención #${id}${d.motivo ? ': ' + d.motivo : ''}`,
      });
    }
    // El turno de la agenda (si lo había) vuelve a quedar pendiente
    if (a.turno_id) await col('turnos').updateOne({ _id: a.turno_id, salon_id: req.salonId, estado: 'atendido' }, { $set: { estado: 'confirmado' } }, ses(s));
    await auditar(s, req, 'anular', 'atencion', id, { motivo: d.motivo ?? null });
    return a.turno_id;
  }).then(async (turnoId) => { if (turnoId) await sincronizarTurno(turnoId); });
  res.json(await detalle(id, req));
});

module.exports = r;
