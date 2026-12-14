// ÚNICA forma de cambiar productos.stock: siempre escribe el movimiento en el libro (movimientos_stock).
// Debe llamarse dentro de una transacción (db.tx) porque bloquea la fila del producto (FOR UPDATE).
const { HttpError, noEncontrado } = require('../util');

/**
 * @param q  función de consulta de la transacción
 * @param m  { salonId, productoId, usuarioId, tipo, cantidad?, envases?, costoUnitario?, atencionId?, compraId?, motivo? }
 *           cantidad = en la medida del producto (usos, ml...); envases = en envases. Pasar uno de los dos, con signo
 *           (negativo = sale del stock).
 * @returns { producto_id, nombre, stock_anterior, stock, envases, cantidad }
 */
async function moverStock(q, m) {
  const [p] = await q(
    'SELECT id, nombre, contenido, costo, stock FROM productos WHERE id = ? AND salon_id = ? FOR UPDATE',
    [m.productoId, m.salonId],
  );
  if (!p) throw noEncontrado('Producto');
  const contenido = Number(p.contenido) > 0 ? Number(p.contenido) : 1;

  let envases, cantidad;
  if (m.envases != null) { envases = Number(m.envases); cantidad = envases * contenido; }
  else if (m.cantidad != null) { cantidad = Number(m.cantidad); envases = cantidad / contenido; }
  else throw new HttpError(400, 'Falta cantidad o envases');
  if (!Number.isFinite(envases) || envases === 0) throw new HttpError(400, 'La cantidad debe ser distinta de cero');

  // Se permite stock negativo (no frenar a la empleada si el stock inicial estaba mal cargado);
  // quien llama puede avisar con el valor devuelto.
  const stock = Math.round((Number(p.stock) + envases) * 10000) / 10000;
  await q('UPDATE productos SET stock = ? WHERE id = ?', [stock, p.id]);
  await q(
    `INSERT INTO movimientos_stock
       (salon_id, producto_id, usuario_id, tipo, cantidad, envases, stock_resultante, costo_unitario, atencion_id, compra_id, motivo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.salonId, p.id, m.usuarioId ?? null, m.tipo, cantidad, envases, stock,
      m.costoUnitario ?? (Number(p.costo) / contenido), m.atencionId ?? null, m.compraId ?? null, m.motivo ?? null,
    ],
  );
  return { producto_id: p.id, nombre: p.nombre, stock_anterior: Number(p.stock), stock, envases, cantidad };
}

module.exports = { moverStock };
