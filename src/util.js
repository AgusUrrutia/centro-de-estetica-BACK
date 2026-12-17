// Utilidades compartidas: errores HTTP, validación con zod, fechas en hora del negocio.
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
/** 'YYYY-MM-DD' existe en el calendario (no 2026-02-31 ni 2026-13-01). */
function fechaExiste(f) {
  const d = new Date(`${f}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
}
const horaExiste = (h) => { const [hh, mm, ss = '0'] = h.split(':').map(Number); return hh < 24 && mm < 60 && ss < 60; };
const v = {
  id: z.coerce.number().int().positive(),
  idOpc: z.preprocess(vacioANull, z.coerce.number().int().positive().nullable()).optional(),
  txt: (max) => z.string().trim().min(1, 'Requerido').max(max),
  txtOpc: (max) => z.preprocess(vacioANull, z.string().trim().max(max).nullable()).optional(),
  monto: z.coerce.number().min(0).max(1e10),
  cantidad: z.coerce.number().min(0).max(1e7),
  pct: z.coerce.number().min(-100).max(1000),
  bool: z.union([z.boolean(), z.literal(0), z.literal(1)]).transform((x) => (x ? 1 : 0)),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD').refine(fechaExiste, 'Fecha inexistente'),
  fechaHora: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/, 'Formato YYYY-MM-DD HH:MM')
    .refine((s) => fechaExiste(s.slice(0, 10)) && horaExiste(s.slice(11)), 'Fecha u hora inexistente')
    .transform((s) => { const x = s.replace('T', ' '); return x.length === 16 ? x + ':00' : x; }), // → 'YYYY-MM-DD HH:MM:SS'
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color #RRGGBB'),
  medioPago: z.enum(['efectivo', 'transferencia', 'debito', 'credito', 'mercadopago', 'otro']),
};

/** Quita las claves undefined (para no pisar campos con null en un $set). */
const limpio = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));

const redondear = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;

// ---- Fechas (texto en la zona horaria del negocio) ----
/** 'YYYY-MM-DD HH:MM:SS' de un Date, en hora del negocio. */
const fechaHoraLocal = (d = new Date()) => d.toLocaleString('sv-SE', { timeZone: cfg.zonaHoraria, hourCycle: 'h23' }).replace(',', '');
const ahora = () => fechaHoraLocal();
/** Fecha de hoy (YYYY-MM-DD) en la zona horaria del negocio. */
const hoy = () => ahora().slice(0, 10);
const primeroDeMes = () => hoy().slice(0, 8) + '01';
/** 'YYYY-MM-DD' + n días (para "hasta" inclusivo: fecha < diaSiguiente(hasta)). */
function sumarDias(fecha, n) {
  if (!fechaExiste(String(fecha).slice(0, 10))) throw new HttpError(400, `Fecha inválida: ${String(fecha).slice(0, 20)} (formato YYYY-MM-DD)`);
  const d = new Date(`${fecha.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const diaSiguiente = (fecha) => sumarDias(fecha, 1);

/** "Nombre Apellido" sin nulls (como CONCAT_WS de MySQL). */
const nombreCompleto = (u) => (u ? [u.nombre, u.apellido].filter((x) => x != null && x !== '').join(' ') : '');

/** Escapa texto para usarlo dentro de una RegExp (búsquedas). */
const escaparRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Paginado simple ?limit=&offset= (máximo 1000). */
function paginado(query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 200, 1), 1000);
  const offset = Math.max(parseInt(query.offset, 10) || 0, 0);
  return { limit, offset };
}

module.exports = {
  HttpError, noEncontrado, validar, z, v, limpio, redondear,
  fechaHoraLocal, ahora, hoy, primeroDeMes, sumarDias, diaSiguiente, nombreCompleto, escaparRegex, paginado,
};
