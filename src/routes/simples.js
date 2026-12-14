// ABM de tablas simples, armados con crud.js
const { HttpError, z, v, porId } = require('../util');
const { crud } = require('./crud');

// ---- Gastos fijos (presupuesto mensual; S.fijos del index.html) ----
const gastosFijos = crud({
  tabla: 'gastos_fijos',
  entidad: 'gasto fijo',
  permiso: 'gastos.gestionar',
  orden: 'orden, id',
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
  tabla: 'gastos',
  entidad: 'gasto',
  permiso: 'gastos.gestionar',
  orden: 'fecha DESC, id DESC',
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
  filtros(req, w, p) {
    if (req.query.desde) { w.push('fecha >= ?'); p.push(req.query.desde); }
    if (req.query.hasta) { w.push('fecha <= ?'); p.push(req.query.hasta); }
    if (req.query.categoria) { w.push('categoria = ?'); p.push(String(req.query.categoria)); }
  },
  async antesDeGuardar(q, req, d) {
    if (d.gasto_fijo_id) await porId(q, 'gastos_fijos', d.gasto_fijo_id, req.salonId, 'Gasto fijo');
  },
  alCrear: (req) => ({ usuario_id: req.usuario.id }),
});

// ---- Clientes ----
const clientes = crud({
  tabla: 'clientes',
  entidad: 'cliente',
  permiso: 'clientes.gestionar',
  orden: 'apellido, nombre',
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
  filtros(req, w, p) {
    if (req.query.q) {
      w.push("(CONCAT_WS(' ', nombre, apellido) LIKE ? OR telefono LIKE ? OR email LIKE ?)");
      const t = `%${req.query.q}%`;
      p.push(t, t, t);
    }
  },
});

// ---- Turnos (agenda) ----
const turnos = crud({
  tabla: 'turnos',
  entidad: 'turno',
  permiso: 'turnos.gestionar',
  orden: 'inicio',
  esquema: z.object({
    cliente_id: v.idOpc,
    usuario_id: v.idOpc,
    tratamiento_id: v.idOpc,
    inicio: v.fechaHora,
    fin: v.fechaHora,
    estado: z.enum(['reservado', 'confirmado', 'atendido', 'ausente', 'cancelado']).optional(),
    notas: v.txtOpc(255),
  }),
  filtros(req, w, p) {
    if (req.query.desde) { w.push('inicio >= ?'); p.push(req.query.desde); }
    if (req.query.hasta) { w.push('inicio < DATE_ADD(?, INTERVAL 1 DAY)'); p.push(req.query.hasta); }
    if (req.query.usuario_id) { w.push('usuario_id = ?'); p.push(Number(req.query.usuario_id)); }
    if (req.query.estado) { w.push('estado = ?'); p.push(String(req.query.estado)); }
  },
  async antesDeGuardar(q, req, d, id) {
    if (d.cliente_id) await porId(q, 'clientes', d.cliente_id, req.salonId, 'Cliente');
    if (d.usuario_id) await porId(q, 'usuarios', d.usuario_id, req.salonId, 'Empleada');
    if (d.tratamiento_id) await porId(q, 'tratamientos', d.tratamiento_id, req.salonId, 'Tratamiento');
    let { inicio, fin } = d;
    if (id && (!inicio || !fin)) {
      const [t] = await q('SELECT inicio, fin FROM turnos WHERE id = ?', [id]);
      inicio = inicio || t.inicio; fin = fin || t.fin;
    }
    if (inicio && fin && fin <= inicio) throw new HttpError(400, 'El fin del turno debe ser posterior al inicio');
  },
  alCrear: (req) => ({ creado_por: req.usuario.id }),
});

module.exports = { gastosFijos, gastos, clientes, turnos };
