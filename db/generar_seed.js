// Genera db/seed.sql a partir del SEED del index.html original (los datos del Excel). Ese index.html es el legado
// y NO está en este repo: se lee de ../../index.html (carpeta de trabajo local). seed.sql ya está generado y versionado,
// así que esto solo hace falta si cambia el seed. Uso: node db/generar_seed.js  →  escribe db/seed.sql
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/const SEED = (\(\(\) => \{[\s\S]*?\n\}\)\(\));/);
if (!m) throw new Error('No encontré "const SEED" en index.html');
const SEED = eval(m[1]);

// Contraseña de los usuarios demo: Demo1234 (bcrypt generado con password_hash de PHP)
const HASH = '$2y$10$gj2IJUgwvSxAROtb1kYu7eTqD9rW0/Ask9Bft7ZzKbC4R6Gdl6ASC';

const q = v => v == null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
const out = [];
const L = s => out.push(s);

L('-- Generado por db/generar_seed.js a partir del SEED de index.html. No editar a mano.');
L('USE estetica;');
L('SET NAMES utf8mb4;');
L('START TRANSACTION;');
L('');
L('-- Salón demo (plantilla: cada marca/salón es una fila de `salones`)');
L(`INSERT INTO salones (slug, nombre, margen_objetivo, dias_mes, dias_semana, redondeo)
VALUES ('demo', 'Centro de Estética', ${SEED.config.margen}, ${SEED.config.diasMes}, ${SEED.config.diasSemana}, ${SEED.config.redondeo});`);
L('SET @s = LAST_INSERT_ID();');
L('');
L('-- Usuarios demo (contraseña: Demo1234 — cambiar en producción)');
L(`INSERT INTO usuarios (salon_id, nombre, apellido, email, password_hash, rol) VALUES
  (NULL, 'Super', 'Admin', 'admin@estetica.local', '${HASH}', 'superadmin'),
  (@s, 'Gaby', NULL, 'dueno@demo.local', '${HASH}', 'dueno'),
  (@s, 'Empleada', 'Demo', 'empleada@demo.local', '${HASH}', 'empleado');`);
L('SET @dueno = (SELECT id FROM usuarios WHERE email = \'dueno@demo.local\');');
L('');

// Categorías (unión de productos y tratamientos, en orden de aparición)
const cats = [...new Set([...SEED.productos.map(p => p.categoria), ...SEED.tratamientos.map(t => t.categoria)])];
L('-- Categorías');
L('INSERT INTO categorias (salon_id, nombre, orden) VALUES\n' + cats.map((c, i) => `  (@s, ${q(c)}, ${i + 1})`).join(',\n') + ';');
const catId = c => `(SELECT id FROM categorias WHERE salon_id = @s AND nombre = ${q(c)})`;
L('');

L('-- Productos (stock en envases)');
for (const p of SEED.productos) {
  L(`INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, ${catId(p.categoria)}, ${q(p.id)}, ${q(p.nombre)}, ${q(p.presentacion)}, ${p.contenido}, ${q(p.medida)}, ${p.costo}, ${p.stock}, ${q(p.obs)});`);
}
L('');
L('-- Movimiento inicial de stock (para que el libro de movimientos cuadre con productos.stock)');
L(`INSERT INTO movimientos_stock (salon_id, producto_id, usuario_id, tipo, cantidad, envases, stock_resultante, costo_unitario, motivo)
SELECT salon_id, id, @dueno, 'inicial', stock * contenido, stock, stock, costo / contenido, 'Carga inicial desde Excel'
FROM productos WHERE salon_id = @s;`);
L('');

const prodId = c => `(SELECT id FROM productos WHERE salon_id = @s AND codigo = ${q(c)})`;
const tratId = c => `(SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = ${q(c)})`;

L('-- Tratamientos y combos');
SEED.tratamientos.forEach((t, i) => {
  L(`INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, ${catId(t.categoria)}, ${q(t.id)}, ${q(t.nombre)}, ${q(t.tipo)}, ${t.precio}, ${t.extra}, ${t.porSemana}, ${i + 1});`);
});
L('');
L('-- Recetas: productos por atención');
for (const t of SEED.tratamientos) for (const it of t.items) {
  L(`INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES (${tratId(t.id)}, ${prodId(it.productoId)}, ${it.cantidad});`);
}
L('');
L('-- Composición de combos');
for (const t of SEED.tratamientos) for (const inc of t.incluye) {
  L(`INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES (${tratId(t.id)}, ${tratId(inc)});`);
}
L('');
L('-- Gastos fijos');
L('INSERT INTO gastos_fijos (salon_id, categoria, detalle, monto, observaciones, orden) VALUES\n' +
  SEED.fijos.map((f, i) => `  (@s, ${q(f.categoria)}, ${q(f.detalle || null)}, ${+f.monto || 0}, ${q(f.obs || null)}, ${i + 1})`).join(',\n') + ';');
L('');
L('COMMIT;');

fs.writeFileSync(path.join(__dirname, 'seed.sql'), out.join('\n') + '\n', 'utf8');
console.log(`seed.sql: ${SEED.productos.length} productos, ${SEED.tratamientos.length} tratamientos, ${SEED.fijos.length} gastos fijos`);
