// Reportes: lo REAL (atenciones registradas, gastos) y la PROYECCIÓN (lo que hoy calcula la pestaña Consumo).
const { Router } = require('express');
const { query } = require('../db');
const { validar, z, v, hoy, primeroDeMes, redondear } = require('../util');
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
  const W = "a.salon_id = ? AND a.estado = 'registrada' AND a.fecha >= ? AND a.fecha < DATE_ADD(?, INTERVAL 1 DAY)";
  const P = [req.salonId, desde, hasta];
  const SUMAS = `COUNT(*) AS atenciones, COALESCE(SUM(a.precio_cobrado), 0) AS ingresos,
    COALESCE(SUM(a.costo_insumos), 0) AS insumos, COALESCE(SUM(a.comision_monto), 0) AS comisiones`;

  const [tot] = await query(`SELECT ${SUMAS} FROM atenciones a WHERE ${W}`, P);
  const porTratamiento = await query(
    `SELECT t.id, t.nombre, ${SUMAS} FROM atenciones a JOIN tratamientos t ON t.id = a.tratamiento_id
     WHERE ${W} GROUP BY t.id, t.nombre ORDER BY ingresos DESC`, P);
  const porEmpleado = await query(
    `SELECT u.id, CONCAT_WS(' ', u.nombre, u.apellido) AS nombre, ${SUMAS} FROM atenciones a JOIN usuarios u ON u.id = a.usuario_id
     WHERE ${W} GROUP BY u.id, u.nombre, u.apellido ORDER BY ingresos DESC`, P);
  const porMedioPago = await query(
    `SELECT COALESCE(a.medio_pago, 'sin dato') AS medio_pago, COUNT(*) AS atenciones, COALESCE(SUM(a.precio_cobrado), 0) AS ingresos
     FROM atenciones a WHERE ${W} GROUP BY a.medio_pago ORDER BY ingresos DESC`, P);
  const gastos = await query(
    `SELECT categoria, COALESCE(SUM(monto), 0) AS total FROM gastos WHERE salon_id = ? AND fecha BETWEEN ? AND ?
     GROUP BY categoria ORDER BY total DESC`, P);
  const totalGastos = gastos.reduce((a, g) => a + Number(g.total), 0);

  res.json({
    desde, hasta,
    totales: {
      ...tot,
      gastos: redondear(totalGastos),
      // Insumos de compras ya están en gastos (categoría Insumos); el costo_insumos de atenciones es informativo
      resultado: redondear(tot.ingresos - tot.comisiones - totalGastos),
      margen_bruto: redondear(tot.ingresos - tot.insumos - tot.comisiones),
    },
    por_tratamiento: porTratamiento,
    por_empleado: porEmpleado,
    por_medio_pago: porMedioPago,
    gastos_por_categoria: gastos,
  });
});

// GET /reportes/proyeccion → mismos números que la pestaña "Consumo" del index.html (según atenciones/semana estimadas)
r.get('/proyeccion', async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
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
