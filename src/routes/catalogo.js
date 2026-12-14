// GET /catalogo → todo lo que el index.html tiene hoy en `S` en una sola llamada, con nombres de campos
// iguales a los del front (productos, tratamientos, fijos, config) para facilitar la migración.
// Los ids son los numéricos de la base; `codigo` conserva el id viejo ('primer', 't_semi').
const { Router } = require('express');
const { query } = require('../db');
const { requiere } = require('../auth');
const { puede } = require('../permisos');
const { cargarCatalogo } = require('../services/costos');

const r = Router();

r.get('/', requiere('catalogo.ver'), async (req, res) => {
  const cat = await cargarCatalogo(query, req.salonId);
  const verCostos = puede(req.usuario, 'costos.ver');
  const s = cat.salon;
  res.json({
    config: { margen: s.margen_objetivo, diasMes: s.dias_mes, diasSemana: s.dias_semana, redondeo: s.redondeo },
    categorias: cat.categorias.filter((c) => c.activo),
    productos: cat.productos.filter((p) => p.activo).map((p) => ({
      id: p.id, codigo: p.codigo, categoria_id: p.categoria_id, categoria: p.categoria, nombre: p.nombre,
      presentacion: p.presentacion, contenido: p.contenido, medida: p.medida,
      ...(verCostos ? { costo: p.costo } : {}), stock: p.stock, stock_minimo: p.stock_minimo, obs: p.observaciones,
    })),
    tratamientos: cat.tratamientos.filter((t) => t.activo).map((t) => ({
      id: t.id, codigo: t.codigo, categoria_id: t.categoria_id, categoria: t.categoria, nombre: t.nombre, tipo: t.tipo,
      porSemana: t.por_semana, precio: t.precio, ...(verCostos ? { extra: t.extra } : {}), duracion_min: t.duracion_min,
      items: t.items.map((i) => ({ productoId: i.producto_id, cantidad: i.cantidad })),
      incluye: t.incluye,
    })),
    fijos: verCostos ? cat.fijos.map((f) => ({ id: f.id, categoria: f.categoria, detalle: f.detalle, monto: f.monto, obs: f.observaciones })) : [],
  });
});

module.exports = r;
