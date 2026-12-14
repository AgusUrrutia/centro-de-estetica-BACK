// Registro de auditoría: quién cambió qué (precios, costos, usuarios, anulaciones, logins).
async function auditar(q, req, accion, entidad, entidadId, datos) {
  await q(
    'INSERT INTO auditoria (salon_id, usuario_id, accion, entidad, entidad_id, datos, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      req.salonId ?? null,
      req.usuario?.id ?? null,
      accion,
      entidad,
      entidadId == null ? null : String(entidadId),
      datos === undefined ? null : JSON.stringify(datos),
      req.ip ?? null,
    ],
  );
}

module.exports = { auditar };
