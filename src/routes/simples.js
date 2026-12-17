// ABM de tablas simples, armados con crud.js
const { z, v, escaparRegex } = require('../util');
const { porId } = require('../db');
const { crud } = require('./crud');

// ---- Gastos fijos (presupuesto mensual; S.fijos del index.html) ----
const gastosFijos = crud({
  coleccion: 'gastos_fijos',
  entidad: 'gasto fijo',
  permiso: 'gastos.gestionar',
  orden: { orden: 1, _id: 1 },
  bajaLogica: true,
  auditar: true,
  esquema: z.object({
    categoria: v.txt(80),
    detalle: v.txtOpc(150),
    monto: v.monto.optional(),
    observaciones: v.txtOpc(255),
    orden: z.coerce.number().int().optional(),
    activo: v.bool.optional(),
  }),
});

// ---- Gastos reales (lo efectivamente pagado) ----
const gastos = crud({
  coleccion: 'gastos',
  entidad: 'gasto',
  permiso: 'gastos.gestionar',
  orden: { fecha: -1, _id: -1 },
  auditar: true,
  esquema: z.object({
    fecha: v.fecha,
    categoria: v.txt(80),
    detalle: v.txtOpc(200),
    monto: v.monto,
    medio_pago: v.medioPago.optional(),
    gasto_fijo_id: v.idOpc,
    comprobante_url: v.txtOpc(255),
  }),
  filtros(req, f) {
    if (req.query.desde || req.query.hasta) {
      f.fecha = {};
      if (req.query.desde) f.fecha.$gte = String(req.query.desde);
      if (req.query.hasta) f.fecha.$lte = String(req.query.hasta);
    }
    if (req.query.categoria) f.categoria = String(req.query.categoria);
  },
  async antesDeGuardar(s, req, d) {
    if (d.gasto_fijo_id) await porId('gastos_fijos', d.gasto_fijo_id, req.salonId, 'Gasto fijo', s);
  },
  alCrear: (req) => ({ usuario_id: req.usuario.id }),
});

// ---- Clientes ----
const clientes = crud({
  coleccion: 'clientes',
  entidad: 'cliente',
  permiso: 'clientes.gestionar',
  orden: { apellido: 1, nombre: 1 },
  bajaLogica: true,
  esquema: z.object({
    nombre: v.txt(80),
    apellido: v.txtOpc(80),
    telefono: v.txtOpc(40),
    email: z.preprocess((x) => (typeof x === 'string' ? x.trim().toLowerCase() || null : x), z.string().email('Email inválido').max(120).nullable()).optional(),
    fecha_nac: z.preprocess((x) => (x === '' ? null : x), v.fecha.nullable()).optional(),
    notas: z.preprocess((x) => (x === '' ? null : x), z.string().max(5000).nullable()).optional(),
    activo: v.bool.optional(),
  }),
  filtros(req, f) {
    if (req.query.q) {
      const re = escaparRegex(String(req.query.q).trim());
      f.$or = [
        { $expr: { $regexMatch: { input: { $concat: ['$nombre', ' ', { $ifNull: ['$apellido', ''] }] }, regex: re, options: 'i' } } },
        { telefono: { $regex: re, $options: 'i' } },
        { email: { $regex: re, $options: 'i' } },
      ];
    }
  },
});

// Los turnos (agenda) tienen su propio router: routes/turnos.js (sincroniza con Google Calendar)

module.exports = { gastosFijos, gastos, clientes };
