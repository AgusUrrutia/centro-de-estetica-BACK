// Registro de auditoría: quién cambió qué (precios, costos, usuarios, anulaciones, logins).
const { col, ses } = require('../db');
const { ahora } = require('../util');

async function auditar(s, req, accion, entidad, entidadId, datos) {
  await col('auditoria').insertOne({
    salon_id: req.salonId ?? null,
    usuario_id: req.usuario?.id ?? null,
    accion,
    entidad,
    entidad_id: entidadId == null ? null : String(entidadId),
    datos: datos === undefined ? null : JSON.parse(JSON.stringify(datos)),
    ip: req.ip ?? null,
    fecha: ahora(),
  }, ses(s));
}

module.exports = { auditar };
