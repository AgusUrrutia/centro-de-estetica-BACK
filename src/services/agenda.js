// Agenda ↔ Google: cada turno se refleja como un evento de Google Calendar y, antes del turno, sale un recordatorio por Gmail.
// Reglas:
//   - El evento va al calendario de la PROFESIONAL del turno si ella conectó su Google (y sigue activa).
//   - Si no, va al calendario del SALÓN (la cuenta de Google de la primera dueña/encargada que la conectó) e invita a la
//     profesional a su mail registrado → Google le manda la invitación y el evento le aparece en su calendario.
//   - El evento lleva aviso por mail (salones.recordatorio_min, por defecto 1 día antes) y en el celular 1 h antes. OJO: esos
//     avisos de Google son para el DUEÑO del calendario; a una invitada le llegan los suyos por defecto. Por eso además:
//   - Recordatorio por Gmail desde la cuenta del salón, a la profesional (y a la clienta si el salón lo activa):
//       · el cron diario (18 h) manda los de los turnos desde ahora hasta el final del día siguiente;
//       · si un turno se carga/mueve cuando el cron que lo cubría ya pasó, se manda en el momento (recordarSiHaceFalta).
// La sincronización nunca hace fallar el guardado del turno: si Google falla, el error queda en turno.google.error.
const cfg = require('../config');
const { col } = require('../db');
const { ahora, nombreCompleto, sumarDias, hoy, HttpError } = require('../util');
const google = require('./google');

const esMailReal = (e) => typeof e === 'string' && /^[^@\s,;<>"()]+@[^@\s,;<>"()]+\.[a-z]{2,}$/i.test(e) && !/\.(local|test|invalid)$/i.test(e);
const PROYECCION_USUARIO = { nombre: 1, apellido: 1, email: 1, rol: 1, activo: 1, color_agenda: 1 };
const HORA_CRON = '18:00:00'; // vercel.json: "0 21 * * *" = 18:00 de Argentina (en el plan Hobby puede correr hasta las 18:59)

/** Cuenta de Google "del salón" con la capacidad pedida ('gmail' | 'calendario'): primera dueña activa que la tenga; si no, encargada. */
async function cuentaSalon(salonId, capacidad = 'gmail') {
  const cuentas = await col('google_cuentas').find({ salon_id: salonId, estado: 'activa', [capacidad]: 1 }).sort({ _id: 1 }).toArray();
  if (!cuentas.length) return null;
  const us = await col('usuarios').find({ _id: { $in: cuentas.map((c) => c.usuario_id) }, activo: 1 }, { projection: { rol: 1, nombre: 1, apellido: 1 } }).toArray();
  for (const rol of ['dueno', 'encargado']) {
    const u = us.find((x) => x.rol === rol);
    if (u) return { ...cuentas.find((c) => c.usuario_id === u._id), usuario: u };
  }
  return null;
}

/** ¿En qué cuenta va el evento de este turno? */
async function destinoDe(turno, prof) {
  if (prof?.activo) {
    const propia = await col('google_cuentas').findOne({ usuario_id: prof._id, estado: 'activa', calendario: 1 });
    if (propia) return { cuenta: propia, invitarProfesional: false };
  }
  const salon = await cuentaSalon(turno.salon_id, 'calendario');
  return salon ? { cuenta: salon, invitarProfesional: true } : null;
}

async function datosTurno(turno) {
  const [salon, trat, cliente, prof] = await Promise.all([
    col('salones').findOne({ _id: turno.salon_id }, { projection: { nombre: 1, direccion: 1, zona_horaria: 1, recordatorio_min: 1, telefono: 1, color_primario: 1, recordar_clientes: 1 } }),
    turno.tratamiento_id ? col('tratamientos').findOne({ _id: turno.tratamiento_id }, { projection: { nombre: 1 } }) : null,
    turno.cliente_id ? col('clientes').findOne({ _id: turno.cliente_id }, { projection: { nombre: 1, apellido: 1, telefono: 1, email: 1 } }) : null,
    turno.usuario_id ? col('usuarios').findOne({ _id: turno.usuario_id }, { projection: PROYECCION_USUARIO }) : null,
  ]);
  return { salon, trat, cliente, prof };
}

const ESTADOS = { reservado: 'Reservado', confirmado: 'Confirmado', atendido: 'Atendido', ausente: 'No vino', cancelado: 'Cancelado' };

function armarEvento(turno, { salon, trat, cliente, prof }, invitarProfesional) {
  const zona = salon?.zona_horaria || cfg.zonaHoraria;
  const iso = (f) => f.replace(' ', 'T');
  const titulo = [trat?.nombre || 'Turno', nombreCompleto(cliente)].filter(Boolean).join(' · ');
  const linea = (k, x) => (x ? `${k}: ${x}` : null);
  const descripcion = [
    linea('Clienta', nombreCompleto(cliente)), linea('Teléfono', cliente?.telefono), linea('Atiende', nombreCompleto(prof)),
    linea('Estado', ESTADOS[turno.estado]), linea('Notas', turno.notas),
    '', `Turno cargado en ${salon?.nombre || 'el salón'}${cfg.appUrl ? ` — ${cfg.appUrl}/#/agenda` : ''}`,
  ].filter((x) => x !== null).join('\n');
  const minutos = Number.isFinite(salon?.recordatorio_min) ? salon.recordatorio_min : 1440;
  return {
    summary: turno.estado === 'reservado' ? `${titulo} (a confirmar)` : titulo,
    description: descripcion,
    location: salon?.direccion || undefined,
    start: { dateTime: iso(turno.inicio), timeZone: zona },
    end: { dateTime: iso(turno.fin), timeZone: zona },
    reminders: { useDefault: false, overrides: [{ method: 'email', minutes: minutos }, { method: 'popup', minutes: 60 }] },
    extendedProperties: { private: { app: 'centro-estetica', turno_id: String(turno._id), salon_id: String(turno.salon_id) } },
    attendees: invitarProfesional && prof?.activo && esMailReal(prof.email) ? [{ email: prof.email, displayName: nombreCompleto(prof) || undefined }] : [],
  };
}

/** Id fijo del evento (base32hex: a-v y 0-9): si dos guardados compiten, el segundo choca (409) en lugar de duplicar el evento. */
const idEvento = (turno) => `ce${turno.salon_id}t${turno._id}`;

async function guardarEstado(turnoId, g) {
  await col('turnos').updateOne({ _id: turnoId }, g ? { $set: { google: g } } : { $unset: { google: '' } });
  return g;
}

/** Borra el evento de Google del turno (si tenía). */
async function quitarEvento(turno) {
  const g = turno.google;
  if (!g?.evento_id || !g.cuenta_id) return;
  const cuenta = await col('google_cuentas').findOne({ _id: g.cuenta_id, estado: 'activa' });
  if (cuenta) await google.borrarEvento(cuenta, g.evento_id);
}

/** Crea el evento; si el id ya existe en ese calendario (carrera, o turno borrado y reactivado) lo actualiza. */
async function crearOActualizar(cuenta, id, evento) {
  try {
    return await google.crearEvento(cuenta, { ...evento, id }, true);
  } catch (e) {
    if (e.status !== 409) throw e;
    return google.actualizarEvento(cuenta, id, { ...evento, status: 'confirmed' }, true);
  }
}

/**
 * Crea/actualiza/borra el evento de Google del turno según su estado actual. Nunca lanza:
 * devuelve el estado guardado en turno.google (o null si no corresponde evento).
 */
async function sincronizarTurno(turnoId) {
  if (!google.configurado()) return null;
  const turno = await col('turnos').findOne({ _id: turnoId });
  if (!turno) return null;
  try {
    // Cancelados/ausentes no ocupan lugar en el calendario
    if (['cancelado', 'ausente'].includes(turno.estado)) {
      await quitarEvento(turno);
      return await guardarEstado(turno._id, null);
    }
    const datos = await datosTurno(turno);
    const destino = await destinoDe(turno, datos.prof);
    if (!destino) {
      await quitarEvento(turno).catch(() => {});
      return await guardarEstado(turno._id, null);
    }
    const evento = armarEvento(turno, datos, destino.invitarProfesional);
    const g = turno.google;
    let id = null;
    if (g?.evento_id && g.cuenta_id === destino.cuenta._id) {
      // Mismo calendario: actualizar. A la invitada solo se le avisa si cambió el horario.
      const cambioHorario = g.inicio !== turno.inicio || g.fin !== turno.fin;
      try {
        id = (await google.actualizarEvento(destino.cuenta, g.evento_id, evento, cambioHorario)).id;
      } catch (e) {
        if (e.status !== 404 && e.status !== 410) throw e; // lo borraron en Google: se vuelve a crear
      }
    } else {
      await quitarEvento(turno).catch(() => {}); // cambió la profesional: sale del calendario anterior
    }
    if (!id) id = (await crearOActualizar(destino.cuenta, idEvento(turno), evento)).id;
    return await guardarEstado(turno._id, {
      cuenta_id: destino.cuenta._id, evento_id: id, email: destino.cuenta.email, inicio: turno.inicio, fin: turno.fin, sincronizado_en: ahora(), error: null,
    });
  } catch (e) {
    console.error('Google Calendar, turno', turnoId, e.message);
    return guardarEstado(turno._id, { ...(turno.google || {}), error: e.message.slice(0, 300), sincronizado_en: ahora() });
  }
}

/** Corre fn sobre cada elemento con a lo sumo `n` en paralelo; se corta (sin empezar nuevos) al pasar `hasta` (ms epoch). */
async function enParalelo(lista, n, fn, hasta = Infinity) {
  let i = 0, cortado = false;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => {
    while (i < lista.length) {
      if (Date.now() > hasta) { cortado = true; return; }
      const x = lista[i++];
      await fn(x);
    }
  }));
  return { cortado };
}

/** Saca de Google los eventos FUTUROS de una cuenta (al desconectarla o al dar de baja a su dueña: no dejar datos de clientas). */
async function quitarEventosDeCuenta(cuenta) {
  const turnos = await col('turnos').find({ 'google.cuenta_id': cuenta._id, inicio: { $gte: ahora() } }, { projection: { google: 1 } }).limit(200).toArray();
  await enParalelo(turnos, 5, (t) => google.borrarEvento(cuenta, t.google.evento_id).catch(() => {}), Date.now() + 25000);
  await col('turnos').updateMany({ 'google.cuenta_id': cuenta._id }, { $unset: { google: '' } });
}

/** Desconecta el Google de un usuario: borra sus eventos futuros, revoca el permiso y resincroniza esos turnos (van al calendario del salón). */
async function desconectarUsuario(usuarioId) {
  const c = await col('google_cuentas').findOne({ usuario_id: usuarioId });
  if (!c) return null;
  const afectados = await col('turnos').find({ 'google.cuenta_id': c._id, inicio: { $gte: ahora() } }, { projection: { _id: 1 } }).limit(60).toArray();
  await quitarEventosDeCuenta(c);
  await google.desconectar(c);
  await enParalelo(afectados, 5, (t) => sincronizarTurno(t._id), Date.now() + 20000);
  return c;
}

// ---- Recordatorios por Gmail ----
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function cuando(inicio) {
  const d = new Date(`${inicio.slice(0, 10)}T12:00:00Z`);
  const dia = inicio.slice(0, 10) === hoy() ? 'hoy' : inicio.slice(0, 10) === sumarDias(hoy(), 1) ? 'mañana' : DIAS[d.getUTCDay()];
  return `${dia} ${inicio.slice(8, 10)}/${inicio.slice(5, 7)} a las ${inicio.slice(11, 16)} h`;
}

function mailRecordatorio({ paraClienta, turno, salon, trat, cliente, prof }) {
  const que = trat?.nombre || 'turno';
  const asunto = paraClienta ? `Recordatorio: ${que} ${cuando(turno.inicio)} — ${salon.nombre}` : `Turno ${cuando(turno.inicio)}: ${que}${cliente ? ` con ${nombreCompleto(cliente)}` : ''}`;
  const filas = [
    ['Cuándo', cuando(turno.inicio)], ['Tratamiento', que],
    ...(paraClienta ? [['Te atiende', nombreCompleto(prof)], ['Dónde', salon.direccion]] : [['Clienta', nombreCompleto(cliente)], ['Teléfono', cliente?.telefono], ['Notas', turno.notas]]),
  ].filter(([, x]) => x);
  const color = /^#[0-9a-f]{6}$/i.test(salon.color_primario || '') ? salon.color_primario : '#b4517a';
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#333">
  <h2 style="color:${color};margin:0 0 12px">✿ ${esc(salon.nombre)}</h2>
  <p>${paraClienta ? `Hola ${esc(cliente?.nombre || '')}, te recordamos tu turno:` : `Hola ${esc(prof?.nombre || '')}, tenés este turno:`}</p>
  <table style="border-collapse:collapse;width:100%">${filas.map(([k, x]) => `<tr><td style="padding:6px 8px;color:#777;width:110px">${esc(k)}</td><td style="padding:6px 8px"><b>${esc(x)}</b></td></tr>`).join('')}</table>
  ${paraClienta ? `<p style="color:#777">Si no podés venir, avisanos${salon.telefono ? ` al ${esc(salon.telefono)}` : ''}.</p>` : cfg.appUrl ? `<p><a href="${esc(cfg.appUrl)}/#/agenda" style="color:${color}">Ver la agenda</a></p>` : ''}
</div>`;
  return { asunto, html };
}

/**
 * Manda el recordatorio de UN turno desde la cuenta del salón. Primero "reserva" el turno (para que dos corridas simultáneas
 * no manden dos veces); solo queda marcado como enviado si salió al menos un mail; si no, vuelve a quedar pendiente.
 * Devuelve { enviados, errores } o null si no correspondía.
 */
async function recordarTurno(turnoId, cuenta, { forzar = false } = {}) {
  // forzar: reenvío a pedido (aunque ya se haya mandado); igual nunca pisa un envío en curso
  const turno = await col('turnos').findOneAndUpdate(
    { _id: turnoId, recordatorio_enviado_en: forzar ? { $ne: 'enviando' } : null, estado: { $in: ['reservado', 'confirmado'] } },
    { $set: { recordatorio_enviado_en: 'enviando' } },
    { returnDocument: 'before' },
  );
  if (!turno) return null;
  const previo = turno.recordatorio_enviado_en ?? null;
  const d = await datosTurno(turno);
  const envios = [];
  if (d.prof?.activo && esMailReal(d.prof.email)) envios.push({ para: d.prof.email, paraClienta: false });
  if (d.salon?.recordar_clientes && esMailReal(d.cliente?.email)) envios.push({ para: d.cliente.email, paraClienta: true });
  const ok = [], errores = [];
  for (const e of envios) {
    try {
      const m = mailRecordatorio({ ...d, turno, paraClienta: e.paraClienta });
      await google.enviarMail(cuenta, { para: e.para, asunto: m.asunto, html: m.html, nombreRemitente: d.salon.nombre });
      ok.push(e.para);
    } catch (err) {
      errores.push(`${e.para}: ${err.message}`.slice(0, 200));
    }
  }
  await col('turnos').updateOne({ _id: turno._id }, {
    $set: {
      // Si no salió ninguno: vuelve a como estaba (pendiente → el cron lo reintenta; reenvío fallido → no borra el envío anterior)
      recordatorio_enviado_en: ok.length ? ahora() : previo,
      ...(ok.length || !previo ? { recordatorio_a: ok } : {}),
      recordatorio_error: errores.join(' · ') || (envios.length ? null : 'Sin destinatarios con mail real'),
    },
  });
  return {
    enviados: ok.length, errores: errores.length, a: ok, detalle: errores,
    clientas_desactivado: !d.salon?.recordar_clientes && esMailReal(d.cliente?.email),
  };
}

/** Reenvío manual desde la agenda ("Enviar recordatorio"). Lanza HttpError con el motivo si no se puede. */
async function recordarAhora(turnoId, salonId) {
  google.exigirConfig();
  const t = await col('turnos').findOne({ _id: turnoId, salon_id: salonId }, { projection: { estado: 1, inicio: 1 } });
  if (!t) throw new HttpError(404, 'Turno no encontrado');
  if (!['reservado', 'confirmado'].includes(t.estado)) throw new HttpError(409, `El turno está ${t.estado}: no se manda recordatorio`);
  if (t.inicio < ahora()) throw new HttpError(409, 'El turno ya pasó');
  const cuenta = await cuentaSalon(salonId, 'gmail');
  if (!cuenta) throw new HttpError(409, 'El salón no tiene una cuenta de Google conectada que pueda enviar mails (la dueña o encargada tiene que conectar su Google en la Agenda)');
  const r = await recordarTurno(turnoId, cuenta, { forzar: true });
  if (!r) throw new HttpError(409, 'Ya se está enviando el recordatorio de este turno');
  return r;
}

/**
 * Cron diario: recordatorios pendientes de todos los salones (turnos reservados/confirmados desde ahora hasta el final
 * del día siguiente). En paralelo (de a 5) y con tope de tiempo para no pasar el límite de Vercel; lo que no llegue,
 * queda pendiente para la próxima corrida.
 */
async function enviarRecordatorios({ limite = 300, segundos = 45 } = {}) {
  const r = { salones: 0, turnos: 0, enviados: 0, errores: 0, sinCuenta: 0, cortado: false };
  if (!google.configurado()) return { ...r, motivo: 'Google no configurado' };
  await col('sistema').updateOne({ _id: 'cron_recordatorios' }, { $set: { ultima: ahora() } }, { upsert: true });
  const hastaTiempo = Date.now() + segundos * 1000;
  const hasta = `${sumarDias(hoy(), 2)} 00:00:00`;
  for (const salon of await col('salones').find({ activo: 1 }, { projection: { _id: 1 } }).toArray()) {
    const turnos = await col('turnos').find({
      salon_id: salon._id, estado: { $in: ['reservado', 'confirmado'] }, inicio: { $gte: ahora(), $lt: hasta }, recordatorio_enviado_en: null,
    }, { projection: { _id: 1 } }).sort({ inicio: 1 }).limit(limite).toArray();
    if (!turnos.length) continue;
    r.salones++;
    const cuenta = await cuentaSalon(salon._id, 'gmail');
    if (!cuenta) { r.sinCuenta += turnos.length; continue; }
    const { cortado } = await enParalelo(turnos, 5, async (t) => {
      const x = await recordarTurno(t._id, cuenta);
      if (!x) return;
      r.turnos++; r.enviados += x.enviados; r.errores += x.errores;
    }, hastaTiempo);
    if (cortado) { r.cortado = true; break; }
  }
  return r;
}

/**
 * Al crear o mover un turno: si el cron que lo cubriría ya pasó (o el turno es antes de la próxima corrida),
 * manda el recordatorio en el momento. Nunca lanza.
 */
async function recordarSiHaceFalta(turnoId) {
  try {
    if (!google.configurado()) return null;
    const t = await col('turnos').findOne({ _id: turnoId }, { projection: { inicio: 1, estado: 1, salon_id: 1, recordatorio_enviado_en: 1 } });
    if (!t || t.recordatorio_enviado_en || !['reservado', 'confirmado'].includes(t.estado) || t.inicio < ahora()) return null;
    const ultima = (await col('sistema').findOne({ _id: 'cron_recordatorios' }))?.ultima || '';
    const yaCorrioHoy = ultima.slice(0, 10) === hoy() || ahora().slice(11) >= '19:00:00';
    const proxima = `${yaCorrioHoy ? sumarDias(hoy(), 1) : hoy()} ${HORA_CRON}`;
    if (t.inicio >= proxima) return null; // lo va a cubrir el cron
    const cuenta = await cuentaSalon(t.salon_id, 'gmail');
    return cuenta ? await recordarTurno(t._id, cuenta) : null;
  } catch (e) {
    console.error('Recordatorio inmediato, turno', turnoId, e.message);
    return null;
  }
}

module.exports = {
  sincronizarTurno, quitarEvento, cuentaSalon, enviarRecordatorios, recordarSiHaceFalta, recordarAhora, desconectarUsuario, enParalelo,
  esMailReal, armarEvento, mailRecordatorio, esc,
};
