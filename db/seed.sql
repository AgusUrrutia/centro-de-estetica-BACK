-- Generado por db/generar_seed.js a partir del SEED de index.html. No editar a mano.
USE estetica;
SET NAMES utf8mb4;
START TRANSACTION;

-- Salón demo (plantilla: cada marca/salón es una fila de `salones`)
INSERT INTO salones (slug, nombre, margen_objetivo, dias_mes, dias_semana, redondeo)
VALUES ('demo', 'Centro de Estética', 50, 20, 5, 500);
SET @s = LAST_INSERT_ID();

-- Usuarios demo (contraseña: Demo1234 — cambiar en producción)
INSERT INTO usuarios (salon_id, nombre, apellido, email, password_hash, rol) VALUES
  (NULL, 'Super', 'Admin', 'admin@estetica.local', '$2y$10$gj2IJUgwvSxAROtb1kYu7eTqD9rW0/Ask9Bft7ZzKbC4R6Gdl6ASC', 'superadmin'),
  (@s, 'Gaby', NULL, 'dueno@demo.local', '$2y$10$gj2IJUgwvSxAROtb1kYu7eTqD9rW0/Ask9Bft7ZzKbC4R6Gdl6ASC', 'dueno'),
  (@s, 'Empleada', 'Demo', 'empleada@demo.local', '$2y$10$gj2IJUgwvSxAROtb1kYu7eTqD9rW0/Ask9Bft7ZzKbC4R6Gdl6ASC', 'empleado');
SET @dueno = (SELECT id FROM usuarios WHERE email = 'dueno@demo.local');

-- Categorías
INSERT INTO categorias (salon_id, nombre, orden) VALUES
  (@s, 'Manicuría', 1),
  (@s, 'Pestañas y Cejas', 2),
  (@s, 'Belleza de Pies', 3),
  (@s, 'Depilación Láser', 4),
  (@s, 'Retiro de Tatuajes', 5),
  (@s, 'Hollywood Peel', 6);

-- Productos (stock en envases)
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'primer', 'Primer / Adherente', 'Unidad', 30, 'usos', 15000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'base', 'Base Coat', 'Unidad', 30, 'usos', 18000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'top', 'Top Coat', 'Unidad', 30, 'usos', 18000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'alcohol', 'Alcohol / Sanitizante', 'Litro', 20, 'usos', 4000, 1, 'Uso diario frecuente');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'semi', 'Geles / Esmaltes Semipermanentes', 'Unidad', 30, 'usos', 12000, 6, 'PAO: 18 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'limas', 'Limas y Buffer', 'Unidad', 5, 'usos', 2500, 10, 'Desgaste rápido / Descartable');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'polygel', 'Polygel (Tubo)', 'Unidad', 36, 'porciones', 22000, 2, 'Kapping usa 2 porciones, esculpidas 3');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'solution', 'Solution / Alcohol isopropílico', 'Unidad', 25, 'usos', 8000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'gelcons', 'Gel de construcción', 'Unidad', 20, 'usos', 20000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'moldes', 'Moldes / Tips Dual System', 'Caja', 20, 'usos', 15000, 1, 'Reutilizables/Descartables');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'tipssoft', 'Tips de Soft Gel (Caja x 100)', 'Caja', 100, 'tips', 25000, 1, '5 tips por servicio aprox.');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 'gluegel', 'Adhesivo para Soft Gel (Glue Gel)', 'Unidad', 20, 'usos', 18000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 'kitlift', 'Kit de Lifting (Lotion 1, 2, 3)', 'Kit', 22, 'usos', 35000, 1, 'PAO: 3 a 6 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 'bighud', 'Bighud / Moldes de silicona', 'Par', 20, 'usos', 6000, 5, 'Reutilizables esterilizados');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 'henna', 'Tintura para cejas / Henna', 'Unidad', 20, 'usos', 16000, 1, 'PAO: 6 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 'cera', 'Cera / Bandas depilatorias', 'Pack', 25, 'usos', 10000, 1, 'Rendimiento por zona');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 'kitlam', 'Kit de Laminado', 'Kit', 18, 'usos', 32000, 1, 'PAO: 3 a 6 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 'esmpies', 'Esmaltes y Base/Top de pies', 'Unidad', 30, 'usos', 12000, 4, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 'reconst', 'Gel acrílico / Reconstructor', 'Unidad', 20, 'usos', 20000, 1, 'PAO: 12 meses');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 'exfol', 'Exfoliante y Crema hidratante', 'Pote', 22, 'usos', 18000, 1, 'Uso por sesión de spa');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 'sales', 'Sales de baño / Ablandador', 'Pote', 25, 'usos', 15000, 1, 'Uso por sesión de spa');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Depilación Láser'), 'gelneutro', 'Gel neutro conductor', 'Litro', 22, 'usos', 9000, 1, 'Rendimiento por zona');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Depilación Láser'), 'descart', 'Descartables (Camilla y barbijos)', 'Unidad', 1, 'unidades', 300, 50, '100% Descartable');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Retiro de Tatuajes'), 'gasas', 'Gasas y Solución fisiológica', 'Pack', 15, 'usos', 5000, 1, 'Uso por sesión');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Retiro de Tatuajes'), 'aposit', 'Apósitos / Cinta micropore', 'Rollos', 20, 'usos', 4000, 1, 'Uso por sesión');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Hollywood Peel'), 'carbon', 'Carbón activado líquido', 'Frasco', 22, 'usos', 45000, 1, 'Rendimiento por sesión');
INSERT INTO productos (salon_id, categoria_id, codigo, nombre, presentacion, contenido, medida, costo, stock, observaciones)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Hollywood Peel'), 'geldesc', 'Gel descongestivo post-peel', 'Pote', 25, 'usos', 22000, 1, 'PAO: 12 meses');

-- Movimiento inicial de stock (para que el libro de movimientos cuadre con productos.stock)
INSERT INTO movimientos_stock (salon_id, producto_id, usuario_id, tipo, cantidad, envases, stock_resultante, costo_unitario, motivo)
SELECT salon_id, id, @dueno, 'inicial', stock * contenido, stock, stock, costo / contenido, 'Carga inicial desde Excel'
FROM productos WHERE salon_id = @s;

-- Tratamientos y combos
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 't_semi', 'Semipermanente', 'individual', 0, 0, 10, 1);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 't_kpoly', 'Kapping Polygel', 'individual', 0, 0, 5, 2);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 't_kgel', 'Kapping Gel', 'individual', 0, 0, 5, 3);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 't_espoly', 'Esculpidas en Polygel', 'individual', 0, 0, 5, 4);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Manicuría'), 't_soft', 'Soft Gel', 'individual', 0, 0, 5, 5);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_lift', 'Lifting de pestañas', 'individual', 0, 0, 5, 6);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_perf', 'Perfilado de cejas', 'individual', 0, 0, 5, 7);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_lam', 'Laminado de cejas', 'individual', 0, 0, 5, 8);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_c1', 'Combo: Lifting + Perfilado + Laminado', 'combo', 0, 0, 0, 9);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_c2', 'Combo: Lifting + Perfilado', 'combo', 0, 0, 0, 10);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Pestañas y Cejas'), 't_c3', 'Combo: Perfilado + Laminado', 'combo', 0, 0, 0, 11);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 't_psemi', 'Semipermanente en pies', 'individual', 0, 0, 10, 12);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 't_prec', 'Reconstrucción', 'individual', 0, 0, 5, 13);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Belleza de Pies'), 't_pspa', 'Spa de pies (Otoño/Invierno)', 'individual', 0, 0, 5, 14);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Depilación Láser'), 't_laser', 'Depilación Láser', 'individual', 0, 0, 10, 15);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Retiro de Tatuajes'), 't_tattoo', 'Retiro de Tatuajes', 'individual', 0, 0, 5, 16);
INSERT INTO tratamientos (salon_id, categoria_id, codigo, nombre, tipo, precio, extra, por_semana, orden)
VALUES (@s, (SELECT id FROM categorias WHERE salon_id = @s AND nombre = 'Hollywood Peel'), 't_peel', 'Hollywood Peel', 'individual', 0, 0, 5, 17);

-- Recetas: productos por atención
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'primer'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'base'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'top'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'alcohol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'semi'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_semi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'limas'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'primer'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'base'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'top'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'alcohol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'polygel'), 2);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kpoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'solution'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kgel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'primer'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kgel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'base'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kgel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'top'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kgel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'alcohol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_kgel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'gelcons'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'primer'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'base'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'top'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'alcohol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'polygel'), 3);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_espoly'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'moldes'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'primer'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'base'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'top'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'alcohol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'tipssoft'), 5);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_soft'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'gluegel'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lift'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'kitlift'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lift'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'bighud'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_perf'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'henna'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_perf'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'cera'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lam'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'kitlam'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_psemi'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'esmpies'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_prec'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'reconst'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_pspa'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'exfol'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_pspa'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'sales'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_laser'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'gelneutro'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_laser'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'descart'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_tattoo'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'gasas'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_tattoo'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'aposit'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_peel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'carbon'), 1);
INSERT INTO tratamiento_productos (tratamiento_id, producto_id, cantidad) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_peel'), (SELECT id FROM productos WHERE salon_id = @s AND codigo = 'geldesc'), 1);

-- Composición de combos
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c1'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lift'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c1'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_perf'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c1'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lam'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c2'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lift'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c2'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_perf'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c3'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_perf'));
INSERT INTO combo_tratamientos (combo_id, tratamiento_id) VALUES ((SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_c3'), (SELECT id FROM tratamientos WHERE salon_id = @s AND codigo = 't_lam'));

-- Gastos fijos
INSERT INTO gastos_fijos (salon_id, categoria, detalle, monto, observaciones, orden) VALUES
  (@s, 'Alquiler', NULL, 0, NULL, 1),
  (@s, 'Luz', NULL, 0, NULL, 2),
  (@s, 'Gas', NULL, 0, NULL, 3),
  (@s, 'Agua', NULL, 0, NULL, 4),
  (@s, 'Internet', NULL, 0, NULL, 5),
  (@s, 'Limpieza', NULL, 0, NULL, 6),
  (@s, 'Publicidad/Marketing', NULL, 0, NULL, 7),
  (@s, 'Sueldos/Comisiones', NULL, 0, NULL, 8);

COMMIT;
