// Carga los datos de DEMOSTRACIÓN en MongoDB: salón "demo" (dueña Gaby), usuarios demo con contraseña Demo1234
// y el catálogo del Excel original (db/catalogo-excel.json).
//
//   npm run seed                    → base local (MONGODB_URI/MONGODB_DB del .env). Falla si ya tiene datos.
//   npm run seed -- --reemplazar    → borra la base y la vuelve a cargar
//
// Por seguridad NO corre contra una base remota (Atlas): los usuarios demo tienen una contraseña conocida.
// En producción usar `npm run superadmin` y crear los salones desde la app.
const cfg = require('../src/config');
const { listo, col, insertar, cerrar } = require('../src/db');
const { ahora } = require('../src/util');
const SEED = require('./catalogo-excel.json');

// bcrypt de "Demo1234" (bcryptjs acepta el formato $2y$ de PHP)
const HASH_DEMO = '$2y$10$gj2IJUgwvSxAROtb1kYu7eTqD9rW0/Ask9Bft7ZzKbC4R6Gdl6ASC';

async function cargarDemo() {
  const { db } = await listo();
  if (await db.collection('salones').countDocuments()) throw new Error(`La base "${db.databaseName}" ya tiene datos. Usá --reemplazar para borrarla y cargarla de nuevo.`);

  const c = SEED.config;
  const s = await insertar('salones', { slug: 'demo', nombre: 'Centro de Estética', margen_objetivo: c.margen, dias_mes: c.diasMes, dias_semana: c.diasSemana, redondeo: c.redondeo });
  await insertar('usuarios', { salon_id: null, nombre: 'Super', apellido: 'Admin', email: 'admin@estetica.local', password_hash: HASH_DEMO, rol: 'superadmin' });
  const dueno = await insertar('usuarios', { salon_id: s, nombre: 'Gaby', email: 'dueno@demo.local', password_hash: HASH_DEMO, rol: 'dueno' });
  await insertar('usuarios', { salon_id: s, nombre: 'Empleada', apellido: 'Demo', email: 'empleada@demo.local', password_hash: HASH_DEMO, rol: 'empleado' });
  return { salon: s, ...(await cargarCatalogo(s, dueno)) };
}

// Carga el catálogo del Excel (categorías, productos con su stock, tratamientos/combos y gastos fijos) en un salón.
// `usuarioId` queda como autor de los movimientos de stock iniciales. También lo usa db/cargar-catalogo.js (Atlas).
async function cargarCatalogo(s, dueno) {
  // Categorías: unión de productos y tratamientos, en orden de aparición
  const nombresCat = [...new Set([...SEED.productos.map((p) => p.categoria), ...SEED.tratamientos.map((t) => t.categoria)])];
  const cat = new Map();
  for (const [i, nombre] of nombresCat.entries()) cat.set(nombre, await insertar('categorias', { salon_id: s, nombre, orden: i + 1 }));

  // Productos (stock en envases) + movimiento inicial, para que el libro de movimientos cuadre con el stock
  const prod = new Map();
  for (const p of SEED.productos) {
    const id = await insertar('productos', {
      salon_id: s, categoria_id: cat.get(p.categoria) ?? null, codigo: p.id, nombre: p.nombre, presentacion: p.presentacion,
      contenido: p.contenido, medida: p.medida, costo: p.costo, stock: p.stock, observaciones: p.obs || null,
    });
    prod.set(p.id, id);
    await insertar('movimientos_stock', {
      salon_id: s, producto_id: id, usuario_id: dueno, tipo: 'inicial', cantidad: p.stock * p.contenido, envases: p.stock,
      stock_resultante: p.stock, costo_unitario: Math.round((p.costo / p.contenido) * 10000) / 10000,
      atencion_id: null, compra_id: null, motivo: 'Carga inicial desde Excel', fecha: ahora(),
    });
  }

  // Tratamientos y combos (receta e incluidos embebidos). Primero los ids, después la composición de los combos.
  const trat = new Map();
  for (const [i, t] of SEED.tratamientos.entries()) {
    trat.set(t.id, await insertar('tratamientos', {
      salon_id: s, categoria_id: cat.get(t.categoria) ?? null, codigo: t.id, nombre: t.nombre, tipo: t.tipo,
      precio: t.precio, extra: t.extra, por_semana: t.porSemana, orden: i + 1,
      items: t.items.map((it) => ({ producto_id: prod.get(it.productoId), cantidad: it.cantidad })),
    }));
  }
  for (const t of SEED.tratamientos.filter((x) => x.incluye.length)) {
    await col('tratamientos').updateOne({ _id: trat.get(t.id) }, { $set: { incluye: t.incluye.map((x) => trat.get(x)) } });
  }

  for (const [i, f] of SEED.fijos.entries()) {
    await insertar('gastos_fijos', { salon_id: s, categoria: f.categoria, detalle: f.detalle || null, monto: +f.monto || 0, observaciones: f.obs || null, orden: i + 1 });
  }
  return { productos: prod.size, tratamientos: trat.size, fijos: SEED.fijos.length };
}

const esLocal = (uri) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|\?|$)/.test(uri);

if (require.main === module) {
  (async () => {
    if (!esLocal(cfg.mongo.uri)) throw new Error('El seed de demostración solo corre contra un MongoDB local (tiene usuarios con contraseña conocida).');
    const { db } = await listo();
    if (process.argv.includes('--reemplazar')) await db.dropDatabase();
    await cerrar(); // reconecta para volver a crear los índices
    const r = await cargarDemo();
    console.log(`Base "${cfg.mongo.db}" cargada: salón demo #${r.salon}, ${r.productos} productos, ${r.tratamientos} tratamientos, ${r.fijos} gastos fijos.`);
    console.log('Usuarios (contraseña Demo1234): admin@estetica.local, dueno@demo.local (Gaby), empleada@demo.local');
  })().catch((e) => { console.error('✘', e.message); process.exitCode = 1; }).finally(cerrar);
}

module.exports = { cargarDemo, cargarCatalogo, esLocal, SEED };
