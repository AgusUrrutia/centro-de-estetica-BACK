// Reportes: lo REAL (atenciones registradas, gastos) y la PROYECCIÓN (lo que hoy calcula la pestaña Consumo).
const { Router } = require('express');
const { col, mapaPorId } = require('../db');
const { validar, z, v, hoy, primeroDeMes, redondear, diaSiguiente, nombreCompleto } = require('../util');
const { requiere } = require('../auth');
const { cargarCatalogo } = require('../services/costos');

const r = Router();
r.use(requiere('reportes.ver'));

const rango = (qs) => validar(z.object({ desde: v.fecha.optional(), hasta: v.fecha.optional() }), qs);

// GET /reportes/resumen?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (por defecto, el mes en curso)
r.get('/resumen', async (req, res) => {
  const d = rango(req.query);
  const desde = d.desde ?? primeroDeMes();
  const hasta = d.hasta ?? hoy();
  const match = { salon_id: req.salonId, estado: 'registrada', fecha: { $gte: desde, $lt: diaSiguiente(hasta) } };
  const SUMAS = {
    atenciones: { $sum: 1 }, ingresos: { $sum: '$precio_cobrado' },
    insumos: { $sum: '$costo_insumos' }, comisiones: { $sum: '$comision_monto' },
  };
  const agrupar = (clave) => col('atenciones').aggregate([{ $match: match }, { $group: { _id: clave, ...SUMAS } }]).toArray();
  const [tot, porT, porU, porMP, gastos] = await Promise.all([
    agrupar(null),
    agrupar('$tratamiento_id'),
    agrupar('$usuario_id'),
    agrupar('$medio_pago'),
    col('gastos').aggregate([
      { $match: { salon_id: req.salonId, fecha: { $gte: desde, $lte: hasta } } },
      { $group: { _id: '$categoria', total: { $sum: '$monto' } } },
    ]).toArray(),
  ]);
  const [ts, us] = await Promise.all([
    mapaPorId('tratamientos', porT.map((x) => x._id), { nombre: 1 }),
    mapaPorId('usuarios', porU.map((x) => x._id), { nombre: 1, apellido: 1 }),
  ]);
  const sumas = (x) => ({
    atenciones: x?.atenciones || 0, ingresos: redondear(x?.ingresos), insumos: redondear(x?.insumos), comisiones: redondear(x?.comisiones),
  });
  const porIngresos = (a, b) => b.ingresos - a.ingresos;
  const t = sumas(tot[0]);
  const gastosCat = gastos.map((g) => ({ categoria: g._id, total: redondear(g.total) })).sort((a, b) => b.total - a.total);
  const totalGastos = gastosCat.reduce((a, g) => a + g.total, 0);

  res.json({
    desde, hasta,
    totales: {
      ...t,
      gastos: redondear(totalGastos),
      // Insumos de compras ya están en gastos (categoría Insumos); el costo_insumos de atenciones es informativo
      resultado: redondear(t.ingresos - t.comisiones - totalGastos),
      margen_bruto: redondear(t.ingresos - t.insumos - t.comisiones),
    },
    por_tratamiento: porT.map((x) => ({ id: x._id, nombre: ts.get(x._id)?.nombre ?? null, ...sumas(x) })).sort(porIngresos),
    por_empleado: porU.map((x) => ({ id: x._id, nombre: nombreCompleto(us.get(x._id)), ...sumas(x) })).sort(porIngresos),
    por_medio_pago: porMP.map((x) => ({ medio_pago: x._id ?? 'sin dato', atenciones: x.atenciones, ingresos: redondear(x.ingresos) })).sort(porIngresos),
    gastos_por_categoria: gastosCat,
  });
});

// GET /reportes/proyeccion → mismos números que la pestaña "Consumo" del index.html (según atenciones/semana estimadas)
r.get('/proyeccion', async (req, res) => {
  const cat = await cargarCatalogo(null, req.salonId);
  const sm = cat.semanasMes();
  const cons = cat.consumoSemanal();

  const productos = [];
  let insumosSemana = 0;
  for (const p of cat.productos) {
    const qSem = cons.get(p.id);
    if (!qSem) continue;
    const g = qSem * cat.costoUnidad(p);
    insumosSemana += g;
    const envasesMes = (qSem * sm) / p.contenido;
    productos.push({
      producto_id: p.id, nombre: p.nombre, categoria: p.categoria, medida: p.medida, presentacion: p.presentacion,
      uso_semana: redondear(qSem, 3), gasto_semana: redondear(g), gasto_quincena: redondear(g * 2), gasto_mes: redondear(g * sm),
      envases_mes: redondear(envasesMes, 2), stock: p.stock, comprar: Math.max(0, Math.ceil(envasesMes - p.stock)),
    });
  }
  let ingresoSemana = 0;
  const tratamientos = cat.tratamientos.filter((t) => t.activo).map((t) => {
    const ci = cat.costoInsumos(t), n = Number(t.por_semana) || 0, g = ci * n;
    ingresoSemana += (Number(t.precio) || 0) * n;
    return { tratamiento_id: t.id, nombre: t.nombre, tipo: t.tipo, por_semana: n, insumos_atencion: redondear(ci),
      gasto_semana: redondear(g), gasto_quincena: redondear(g * 2), gasto_mes: redondear(g * sm) };
  });
  const fijos = cat.totalFijos();
  res.json({
    semanas_mes: redondear(sm, 2),
    atenciones_semana: cat.atencionesSemana(),
    atenciones_mes: redondear(cat.atencionesMes(), 1),
    fijo_por_atencion: redondear(cat.fijoPorAtencion()),
    totales: {
      insumos_semana: redondear(insumosSemana), insumos_quincena: redondear(insumosSemana * 2), insumos_mes: redondear(insumosSemana * sm),
      gastos_fijos_mes: redondear(fijos), costo_total_mes: redondear(insumosSemana * sm + fijos),
      ingreso_mes: redondear(ingresoSemana * sm), resultado_mes: redondear(ingresoSemana * sm - insumosSemana * sm - fijos),
    },
    tratamientos,
    productos,
  });
});

module.exports = r;
