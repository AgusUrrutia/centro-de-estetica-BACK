// ÚNICA forma de cambiar productos.stock: siempre escribe el movimiento en el libro (movimientos_stock).
// El stock se actualiza con una operación atómica sobre el documento del producto (no hace falta bloquear),
// y dentro de una transacción (db.tx) si la base la soporta.
const { col, ses, insertar } = require('../db');
const { HttpError, noEncontrado, redondear, ahora } = require('../util');

/**
 * @param s  sesión de la transacción (o null)
 * @param m  { salonId, productoId, usuarioId, tipo, cantidad?, envases?, costoUnitario?, atencionId?, compraId?, motivo? }
 *           cantidad = en la medida del producto (usos, ml...); envases = en envases. Pasar uno de los dos, con signo
 *           (negativo = sale del stock).
 * @returns { producto_id, nombre, stock_anterior, stock, envases, cantidad }
 */
async function moverStock(s, m) {
  const p0 = await col('productos').findOne({ _id: Number(m.productoId), salon_id: m.salonId }, ses(s, { projection: { contenido: 1 } }));
  if (!p0) throw noEncontrado('Producto');
  const contenido = Number(p0.contenido) > 0 ? Number(p0.contenido) : 1;

  let envases, cantidad;
  if (m.envases != null) { envases = Number(m.envases); cantidad = envases * contenido; }
  else if (m.cantidad != null) { cantidad = Number(m.cantidad); envases = cantidad / contenido; }
  else throw new HttpError(400, 'Falta cantidad o envases');
  if (!Number.isFinite(envases) || envases === 0) throw new HttpError(400, 'La cantidad debe ser distinta de cero');
  envases = redondear(envases, 4);
  cantidad = redondear(cantidad, 3);

  // Se permite stock negativo (no frenar a la empleada si el stock inicial estaba mal cargado);
  // quien llama puede avisar con el valor devuelto. Suma y redondeo a 4 decimales en una sola operación atómica.
  const p = await col('productos').findOneAndUpdate(
    { _id: p0._id, salon_id: m.salonId },
    [{ $set: { stock: { $round: [{ $add: ['$stock', envases] }, 4] }, actualizado_en: ahora() } }],
    ses(s, { returnDocument: 'after', projection: { nombre: 1, stock: 1, costo: 1 } }),
  );
  const stock = Number(p.stock);
  await insertar('movimientos_stock', {
    salon_id: m.salonId, producto_id: p._id, usuario_id: m.usuarioId ?? null, tipo: m.tipo, cantidad, envases,
    stock_resultante: stock, costo_unitario: redondear(m.costoUnitario ?? Number(p.costo) / contenido, 4),
    atencion_id: m.atencionId ?? null, compra_id: m.compraId ?? null, motivo: m.motivo ?? null, fecha: ahora(),
  }, s);
  return { producto_id: p._id, nombre: p.nombre, stock_anterior: redondear(stock - envases, 4), stock, envases, cantidad };
}

module.exports = { moverStock };
