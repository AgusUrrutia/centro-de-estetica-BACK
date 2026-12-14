// Test de integración contra la base real (la del .env). Crea un salón de prueba con el superadmin del seed,
// ejercita los flujos principales y al final borra todo lo que creó. No toca los datos del salón demo.
// Uso: npm test   (requiere MariaDB corriendo y db/schema.sql + db/seed.sql aplicados)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { crearApp } = require('../src/app');
const { pool } = require('../src/db');
const cfg = require('../src/config');

let server, base, salonId;
const slug = `test-${Date.now()}`;
const tokens = {};

async function api(method, path, body, quien = 'dueno', extraHeaders = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tokens[quien] ? { Authorization: `Bearer ${tokens[quien]}` } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
const login = async (email, password) => (await api('POST', '/auth/login', { email, password }, null)).data;

before(async () => {
  server = crearApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}${cfg.basePath}`;
  tokens.super = (await login('admin@estetica.local', 'Demo1234')).token;
  assert.ok(tokens.super, 'login superadmin del seed');
});

after(async () => {
  if (salonId) {
    const c = await pool.getConnection();
    try {
      for (const sql of [
        'DELETE FROM movimientos_stock WHERE salon_id = ?',
        'DELETE ap FROM atencion_productos ap JOIN atenciones a ON a.id = ap.atencion_id WHERE a.salon_id = ?',
        'DELETE FROM gastos WHERE salon_id = ?',
        'DELETE FROM atenciones WHERE salon_id = ?',
        'DELETE ci FROM compra_items ci JOIN compras c ON c.id = ci.compra_id WHERE c.salon_id = ?',
        'DELETE FROM compras WHERE salon_id = ?',
        'DELETE FROM turnos WHERE salon_id = ?',
        'DELETE FROM clientes WHERE salon_id = ?',
        'DELETE FROM tratamientos WHERE salon_id = ?',
        'DELETE FROM productos WHERE salon_id = ?',
        'DELETE FROM categorias WHERE salon_id = ?',
        'DELETE FROM gastos_fijos WHERE salon_id = ?',
        'DELETE FROM auditoria WHERE salon_id = ?',
        'DELETE FROM usuarios WHERE salon_id = ?',
        'DELETE FROM salones WHERE id = ?',
      ]) await c.query(sql, [salonId]);
    } finally { c.release(); }
  }
  server?.close();
  await pool.end();
});

test('salón nuevo + dueño (superadmin)', async () => {
  const r = await api('POST', '/salones', {
    slug, nombre: 'Salón Test', color_primario: '#336699',
    dueno: { nombre: 'Dueña', email: `${slug}@test.local`, password: 'Clave1234' },
  }, 'super');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  salonId = r.data.id;
  const l = await login(`${slug}@test.local`, 'Clave1234');
  tokens.dueno = l.token;
  assert.equal(l.usuario.rol, 'dueno');
  assert.equal(l.usuario.debe_cambiar_pass, 1);
  assert.equal(l.salon.color_primario, '#336699');
  assert.ok(l.permisos.includes('usuarios.gestionar'));
});

test('login incorrecto → 401', async () => {
  const r = await api('POST', '/auth/login', { email: `${slug}@test.local`, password: 'mala' }, null);
  assert.equal(r.status, 401);
});

let prodA, prodB, trat, combo;
test('catálogo: categoría, productos, tratamiento con receta y combo', async () => {
  const cat = (await api('POST', '/categorias', { nombre: 'Manos' })).data;
  prodA = (await api('POST', '/productos', { categoria_id: cat.id, nombre: 'Esmalte', contenido: 30, medida: 'usos', costo: 12000, stock: 2, stock_minimo: 0.5 })).data;
  prodB = (await api('POST', '/productos', { categoria_id: cat.id, nombre: 'Lima', contenido: 5, medida: 'usos', costo: 2500, stock: 10 })).data;
  assert.equal(prodA.costo_unidad, 400);
  assert.equal(prodA.stock, 2);

  const r = await api('POST', '/tratamientos', { categoria_id: cat.id, nombre: 'Semi', precio: 10000, por_semana: 10,
    items: [{ producto_id: prodA.id, cantidad: 1 }, { producto_id: prodB.id, cantidad: 1 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  trat = r.data;
  assert.equal(trat.calculo.insumos, 900); // 400 + 500

  combo = (await api('POST', '/tratamientos', { nombre: 'Combo', tipo: 'combo', precio: 15000, incluye: [trat.id] })).data;
  assert.equal(combo.calculo.insumos, 900);
  assert.equal(combo.precio_por_separado, 10000);

  const mal = await api('POST', '/tratamientos', { nombre: 'X', tipo: 'combo', incluye: [combo.id] });
  assert.equal(mal.status, 400, 'un combo no puede incluir otro combo');
});

test('ABM de usuarios + permisos de empleada', async () => {
  const r = await api('POST', '/usuarios', { nombre: 'Emple', email: `emp-${slug}@test.local`, password: 'Clave1234', rol: 'empleado', comision_pct: 10 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.password_hash, undefined, 'nunca devolver el hash');
  tokens.emp = (await login(`emp-${slug}@test.local`, 'Clave1234')).token;

  assert.equal((await api('GET', '/usuarios', null, 'emp')).status, 403);
  assert.equal((await api('PUT', `/tratamientos/${trat.id}`, { precio: 1 }, 'emp')).status, 403);
  const t = (await api('GET', `/tratamientos/${trat.id}`, null, 'emp')).data;
  assert.equal(t.calculo, undefined, 'la empleada no ve costos');
  const p = (await api('GET', `/productos/${prodA.id}`, null, 'emp')).data;
  assert.equal(p.costo, undefined);
  assert.equal(p.stock, 2, 'pero sí ve el stock');

  const dup = await api('POST', '/usuarios', { nombre: 'Otra', email: `emp-${slug}@test.local`, password: 'Clave1234' });
  assert.equal(dup.status, 409, 'email duplicado');
});

let atencionId;
test('empleada registra atención → descuenta stock y calcula comisión', async () => {
  const r = await api('POST', '/atenciones', { tratamiento_id: trat.id, medio_pago: 'efectivo',
    productos: [{ producto_id: prodA.id, cantidad: 1.5 }, { producto_id: prodB.id, cantidad: 1 }] }, 'emp');
  assert.equal(r.status, 201, JSON.stringify(r.data));
  atencionId = r.data.id;
  assert.equal(r.data.precio_cobrado, 10000);
  assert.equal(r.data.comision_monto, 1000);
  assert.equal(r.data.costo_insumos, undefined, 'sin costos para la empleada');

  const p = (await api('GET', `/productos/${prodA.id}`)).data;
  assert.equal(p.stock, 1.95); // 2 - 1.5/30
  const d = (await api('GET', `/atenciones/${atencionId}`)).data;
  assert.equal(d.costo_insumos, 1100); // 1.5*400 + 500

  const sinProductos = await api('POST', '/atenciones', { tratamiento_id: combo.id }, 'emp');
  assert.equal(sinProductos.data.productos.length, 2, 'sin productos usa la receta (combo expandido)');
  assert.equal((await api('POST', `/atenciones/${atencionId}/anular`, {}, 'emp')).status, 403);
});

test('anular atención devuelve el stock', async () => {
  const r = await api('POST', `/atenciones/${atencionId}/anular`, { motivo: 'error de carga' });
  assert.equal(r.status, 200);
  assert.equal(r.data.estado, 'anulada');
  const p = (await api('GET', `/productos/${prodA.id}`)).data;
  assert.equal(p.stock, 1.9667); // 2 - 1/30 (queda solo la del combo)
  assert.equal((await api('POST', `/atenciones/${atencionId}/anular`, {})).status, 409);
});

test('consumo suelto, compra y ajuste', async () => {
  assert.equal((await api('POST', '/stock/consumo', { producto_id: prodB.id, envases: 1, motivo: 'se rompió' }, 'emp')).status, 201);
  const c = await api('POST', '/compras', { proveedor: 'Distri', items: [{ producto_id: prodA.id, envases: 3, costo_envase: 15000 }] });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.equal(c.data.total, 45000);
  const p = (await api('GET', `/productos/${prodA.id}`)).data;
  assert.equal(p.stock, 4.9667);
  assert.equal(p.costo, 15000, 'la compra actualiza el costo');
  const g = (await api('GET', '/gastos')).data;
  assert.equal(g[0].monto, 45000, 'la compra genera el gasto');

  const aj = await api('POST', '/stock/ajuste', { producto_id: prodA.id, stock_real: 5 });
  assert.equal(aj.data.stock, 5);
  const movs = (await api('GET', `/stock/movimientos?producto_id=${prodA.id}`)).data;
  assert.deepEqual(movs.map((m) => m.tipo), ['ajuste', 'compra', 'ajuste', 'consumo', 'consumo', 'inicial']);
  assert.equal(movs[0].stock_resultante, 5);
});

test('aislamiento entre salones', async () => {
  // El dueño del salón demo no ve productos del salón de prueba
  tokens.demo = (await login('dueno@demo.local', 'Demo1234')).token;
  assert.equal((await api('GET', `/productos/${prodA.id}`, null, 'demo')).status, 404);
  assert.equal((await api('PUT', `/tratamientos/${trat.id}`, { precio: 1 }, 'demo')).status, 404);
  const r = await api('POST', '/atenciones', { tratamiento_id: trat.id }, 'demo');
  assert.equal(r.status, 404);
  // Y no puede usar X-Salon-Id para saltar de salón (solo el superadmin)
  const x = await api('GET', `/productos/${prodA.id}`, null, 'demo', { 'X-Salon-Id': String(salonId) });
  assert.equal(x.status, 404);
  const sa = await api('GET', `/productos/${prodA.id}`, null, 'super', { 'X-Salon-Id': String(salonId) });
  assert.equal(sa.status, 200);
});

test('reportes y baja de usuario', async () => {
  const r = (await api('GET', '/reportes/resumen')).data;
  assert.equal(r.totales.atenciones, 1); // la anulada no cuenta
  assert.equal(r.totales.ingresos, 15000);
  const emp = (await api('GET', '/usuarios?rol=empleado')).data[0];
  assert.equal((await api('DELETE', `/usuarios/${emp.id}`)).status, 200);
  assert.equal((await api('GET', '/auth/me', null, 'emp')).status, 401, 'la baja cierra sus sesiones');
});
