// ABM de tablas simples, armados con crud.js
const { HttpError, z, v, escaparRegex, diaSiguiente } = require('../util');
const { col, ses, porId } = require('../db');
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
    email: v.txtOpc(120),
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

// ---- Turnos (agenda) ----
const turnos = crud({
  coleccion: 'turnos',
  entidad: 'turno',
  permiso: 'turnos.gestionar',
  orden: { inicio: 1, _id: 1 },
  esquema: z.object({
    cliente_id: v.idOpc,
    usuario_id: v.idOpc,
    tratamiento_id: v.idOpc,
    inicio: v.fechaHora,
    fin: v.fechaHora,
    estado: z.enum(['reservado', 'confirmado', 'atendido', 'ausente', 'cancelado']).optional(),
    notas: v.txtOpc(255),
  }),
  filtros(req, f) {
    if (req.query.desde || req.query.hasta) {
      f.inicio = {};
      if (req.query.desde) f.inicio.$gte = String(req.query.desde);
      if (req.query.hasta) f.inicio.$lt = diaSiguiente(String(req.query.hasta));
    }
    if (req.query.usuario_id) f.usuario_id = Number(req.query.usuario_id);
    if (req.query.estado) f.estado = String(req.query.estado);
  },
  async antesDeGuardar(s, req, d, id) {
    if (d.cliente_id) await porId('clientes', d.cliente_id, req.salonId, 'Cliente', s);
    if (d.usuario_id) await porId('usuarios', d.usuario_id, req.salonId, 'Empleada', s);
    if (d.tratamiento_id) await porId('tratamientos', d.tratamiento_id, req.salonId, 'Tratamiento', s);
    let { inicio, fin } = d;
    if (id && (!inicio || !fin)) {
      const t = await col('turnos').findOne({ _id: id }, ses(s, { projection: { inicio: 1, fin: 1 } }));
      inicio = inicio || t.inicio; fin = fin || t.fin;
    }
    if (inicio && fin && fin <= inicio) throw new HttpError(400, 'El fin del turno debe ser posterior al inicio');
  },
  alCrear: (req) => ({ creado_por: req.usuario.id }),
});

module.exports = { gastosFijos, gastos, clientes, turnos };
