// Turnos (agenda). Cada alta/cambio/baja se refleja en Google Calendar (services/agenda.js) si el salón lo conectó.
// La respuesta trae los nombres (clienta, tratamiento, profesional) y el color de la profesional para el calendario.
const { Router } = require('express');
const { col, insertar, porId, mapaPorId, doc } = require('../db');
const { HttpError, validar, limpio, z, v, diaSiguiente, nombreCompleto } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');
const { sincronizarTurno, quitarEvento, recordarSiHaceFalta, recordarAhora } = require('../services/agenda');

const ESTADOS = ['reservado', 'confirmado', 'atendido', 'ausente', 'cancelado'];
const esquema = z.object({
  cliente_id: v.idOpc,
  usuario_id: v.idOpc,
  tratamiento_id: v.idOpc,
  inicio: v.fechaHora,
  fin: v.fechaHora.optional(), // si no viene: inicio + duración del tratamiento (o 60 min)
  estado: z.enum(ESTADOS).optional(),
  notas: v.txtOpc(255),
});

/** 'YYYY-MM-DD HH:MM:SS' + minutos (aritmética de reloj, sin zona horaria). */
function sumarMinutos(f, min) {
  const d = new Date(`${f.replace(' ', 'T')}Z`);
  d.setUTCMinutes(d.getUTCMinutes() + min);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function conNombres(lista) {
  const [cs, ts, us] = await Promise.all([
    mapaPorId('clientes', lista.map((t) => t.cliente_id), { nombre: 1, apellido: 1, telefono: 1, email: 1 }),
    mapaPorId('tratamientos', lista.map((t) => t.tratamiento_id), { nombre: 1, duracion_min: 1 }),
    mapaPorId('usuarios', lista.map((t) => t.usuario_id), { nombre: 1, apellido: 1, color_agenda: 1 }),
  ]);
  return lista.map((t0) => {
    const { google, ...t } = doc(t0);
    const c = cs.get(t.cliente_id), u = us.get(t.usuario_id);
    return {
      ...t,
      cliente: nombreCompleto(c) || null, cliente_telefono: c?.telefono ?? null, cliente_email: c?.email ?? null,
      tratamiento: ts.get(t.tratamiento_id)?.nombre ?? null,
      profesional: nombreCompleto(u) || null, color: u?.color_agenda ?? null,
      google: google ? { sincronizado: Boolean(google.evento_id) && !google.error, email: google.email ?? null, error: google.error ?? null } : null,
    };
  });
}
const uno = async (id) => (await conNombres([await col('turnos').findOne({ _id: id })]))[0];

/** Valida referencias del salón, completa el fin y controla el orden de las horas. Devuelve avisos (superposición). */
async function preparar(req, d, actual) {
  if (d.cliente_id) await porId('clientes', d.cliente_id, req.salonId, 'Cliente');
  if (d.usuario_id) {
    const u = await porId('usuarios', d.usuario_id, req.salonId, 'Profesional');
    if (!u.activo && d.usuario_id !== actual?.usuario_id) throw new HttpError(400, 'Esa profesional está dada de baja');
  }
  let trat = null;
  if (d.tratamiento_id) trat = await porId('tratamientos', d.tratamiento_id, req.salonId, 'Tratamiento');
  const inicio = d.inicio || actual?.inicio;
  if (!d.fin && (!actual || d.inicio || d.tratamiento_id)) {
    // Sin fin: duración del tratamiento elegido; al mover un turno existente, la duración que ya tenía; si no, 60 min
    const durActual = actual ? (new Date(`${actual.fin.replace(' ', 'T')}Z`) - new Date(`${actual.inicio.replace(' ', 'T')}Z`)) / 60000 : 0;
    const dur = (d.tratamiento_id && trat?.duracion_min) || durActual || trat?.duracion_min || 60;
    d.fin = sumarMinutos(inicio, dur);
  }
  const fin = d.fin || actual?.fin;
  if (fin <= inicio) throw new HttpError(400, 'El fin del turno debe ser posterior al inicio');

  const avisos = [];
  const usuarioId = d.usuario_id !== undefined ? d.usuario_id : actual?.usuario_id;
  if (usuarioId) {
    const choque = await col('turnos').findOne({
      salon_id: req.salonId, usuario_id: usuarioId, estado: { $in: ['reservado', 'confirmado'] },
      inicio: { $lt: fin }, fin: { $gt: inicio }, ...(actual ? { _id: { $ne: actual.id } } : {}),
    });
    if (choque) avisos.push(`Se superpone con otro turno de la misma profesional (${choque.inicio.slice(11, 16)} a ${choque.fin.slice(11, 16)})`);
  }
  return avisos;
}

const r = Router();
r.use(requiere('turnos.gestionar'));

r.get('/', async (req, res) => {
  const f = { salon_id: req.salonId };
  if (req.query.desde || req.query.hasta) {
    f.inicio = {};
    if (req.query.desde) f.inicio.$gte = String(req.query.desde);
    if (req.query.hasta) f.inicio.$lt = diaSiguiente(String(req.query.hasta));
  }
  if (req.query.usuario_id) f.usuario_id = Number(req.query.usuario_id);
  if (req.query.cliente_id) f.cliente_id = Number(req.query.cliente_id);
  if (req.query.estado) f.estado = { $in: String(req.query.estado).split(',') };
  const lista = await col('turnos').find(f).sort({ inicio: 1, _id: 1 }).limit(2000).toArray();
  res.json(await conNombres(lista));
});

// Profesionales para la agenda (cualquiera que use la agenda; solo datos mínimos, sin email ni comisiones)
r.get('/profesionales', async (req, res) => {
  const us = await col('usuarios').find({ salon_id: req.salonId, activo: 1, rol: { $ne: 'superadmin' } }, { projection: { nombre: 1, apellido: 1, rol: 1, color_agenda: 1 } })
    .sort({ nombre: 1 }).toArray();
  res.json(us.map(doc));
});

r.get('/:id', async (req, res) => {
  await porId('turnos', req.params.id, req.salonId, 'Turno');
  res.json(await uno(Number(req.params.id)));
});

r.post('/', async (req, res) => {
  const d = limpio(validar(esquema, req.body));
  const avisos = await preparar(req, d);
  const id = await insertar('turnos', { ...d, salon_id: req.salonId, creado_por: req.usuario.id });
  await auditar(null, req, 'crear', 'turno', id, d);
  await sincronizarTurno(id);
  await recordarSiHaceFalta(id); // si el cron que lo cubría ya pasó, el recordatorio sale ahora
  res.status(201).json({ ...(await uno(id)), avisos });
});

r.put('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const actual = await porId('turnos', id, req.salonId, 'Turno');
  const d = limpio(validar(esquema.partial(), req.body));
  const avisos = await preparar(req, d, actual);
  // Si cambió el horario, el recordatorio se vuelve a mandar
  // El recordatorio se vuelve a mandar si cambió el horario o si el turno se reactivó (estaba cancelado / no vino)
  const reactivado = d.estado && ['cancelado', 'ausente'].includes(actual.estado) && ['reservado', 'confirmado'].includes(d.estado);
  if ((d.inicio && d.inicio !== actual.inicio) || reactivado) d.recordatorio_enviado_en = null;
  if (Object.keys(d).length) await col('turnos').updateOne({ _id: id }, { $set: d });
  await auditar(null, req, 'editar', 'turno', id, { antes: { inicio: actual.inicio, fin: actual.fin, estado: actual.estado }, cambios: d });
  await sincronizarTurno(id);
  if (d.recordatorio_enviado_en === null) await recordarSiHaceFalta(id);
  res.json({ ...(await uno(id)), avisos });
});

// Mandar (o volver a mandar) ahora el recordatorio por mail: a la profesional y, si el salón lo activó, a la clienta
r.post('/:id/recordatorio', async (req, res) => {
  const id = Number(req.params.id);
  const x = await recordarAhora(id, req.salonId);
  await auditar(null, req, 'recordatorio', 'turno', id, { a: x.a, errores: x.detalle });
  res.json({ ...(await uno(id)), recordatorio: x });
});

r.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const t = await col('turnos').findOne({ _id: id, salon_id: req.salonId });
  if (!t) throw new HttpError(404, 'Turno no encontrado');
  await quitarEvento(t).catch((e) => console.error('Google Calendar, borrar turno', id, e.message));
  await col('turnos').deleteOne({ _id: id });
  await auditar(null, req, 'eliminar', 'turno', id, { inicio: t.inicio });
  res.json({ ok: true });
});

module.exports = r;
module.exports.sumarMinutos = sumarMinutos;
