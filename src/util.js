// Utilidades compartidas: errores HTTP, validación con zod y helpers de SQL.
const { z } = require('zod');
const cfg = require('./config');

class HttpError extends Error {
  constructor(status, message, detalle) {
    super(message);
    this.status = status;
    this.detalle = detalle;
  }
}
const noEncontrado = (que = 'Registro') => new HttpError(404, `${que} no encontrado`);

function validar(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    throw new HttpError(400, 'Datos inválidos', r.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message })));
  }
  return r.data;
}

// ---- Tipos reutilizables ----
const vacioANull = (v) => (v === '' ? null : v);
const v = {
  id: z.coerce.number().int().positive(),
  idOpc: z.preprocess(vacioANull, z.coerce.number().int().positive().nullable()).optional(),
  txt: (max) => z.string().trim().min(1, 'Requerido').max(max),
  txtOpc: (max) => z.preprocess(vacioANull, z.string().trim().max(max).nullable()).optional(),
  monto: z.coerce.number().min(0).max(1e10),
  cantidad: z.coerce.number().min(0).max(1e7),
  pct: z.coerce.number().min(-100).max(1000),
  bool: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform((x) => (x ? 1 : 0)),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD'),
  fechaHora: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/, 'Formato YYYY-MM-DD HH:MM')
    .transform((s) => { const x = s.replace('T', ' '); return x.length === 16 ? x + ':00' : x; }), // → 'YYYY-MM-DD HH:MM:SS'
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color #RRGGBB'),
  medioPago: z.enum(['efectivo', 'transferencia', 'debito', 'credito', 'mercadopago', 'otro']),
};

/** Quita las claves undefined (para no pisar columnas con NULL en `SET ?`). */
const limpio = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));

const redondear = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;

/** Fecha de hoy (YYYY-MM-DD) en la zona horaria del negocio. */
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: cfg.zonaHoraria });
const primeroDeMes = () => hoy().slice(0, 8) + '01';

/** Busca una fila del salón o lanza 404. */
async function porId(q, tabla, id, salonId, que) {
  const [row] = await q(`SELECT * FROM ${tabla} WHERE id = ? AND salon_id = ?`, [id, salonId]);
  if (!row) throw noEncontrado(que);
  return row;
}

/** Paginado simple ?limit=&offset= (máximo 1000). */
function paginado(query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 200, 1), 1000);
  const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
  return { limit, offset };
}

module.exports = { HttpError, noEncontrado, validar, z, v, limpio, redondear, hoy, primeroDeMes, porId, paginado };
