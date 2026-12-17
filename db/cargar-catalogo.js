// Carga el catálogo del Excel original (db/catalogo-excel.json) en un salón que YA existe y está vacío:
// categorías, productos con su stock (+ movimiento "inicial"), tratamientos/combos con su receta y gastos fijos.
// No crea usuarios. Sirve contra Atlas (usa MONGODB_URI/MONGODB_DB del entorno o del .env).
//
//   npm run catalogo -- <slug del salón>
//
// Se niega si el salón ya tiene productos, tratamientos, categorías o gastos fijos (no duplica).
const cfg = require('../src/config');
const { listo, col, cerrar } = require('../src/db');
const { cargarCatalogo, SEED } = require('./seed');

(async () => {
  const slug = process.argv[2];
  if (!slug) throw new Error('Uso: npm run catalogo -- <slug del salón>');
  await listo();
  const salon = await col('salones').findOne({ slug });
  if (!salon) throw new Error(`No existe el salón "${slug}".`);
  for (const n of ['productos', 'tratamientos', 'categorias', 'gastos_fijos']) {
    if (await col(n).countDocuments({ salon_id: salon._id })) throw new Error(`El salón "${salon.nombre}" ya tiene ${n}: no se carga nada para no duplicar.`);
  }
  const dueno = await col('usuarios').findOne({ salon_id: salon._id, rol: 'dueno', activo: 1 }, { sort: { _id: 1 } });
  if (!dueno) throw new Error(`El salón "${salon.nombre}" no tiene un dueño activo.`);

  const c = SEED.config;
  await col('salones').updateOne({ _id: salon._id }, { $set: { margen_objetivo: c.margen, dias_mes: c.diasMes, dias_semana: c.diasSemana, redondeo: c.redondeo } });
  const r = await cargarCatalogo(salon._id, dueno._id);
  console.log(`Base "${cfg.mongo.db}", salón "${salon.nombre}" (#${salon._id}): ${r.productos} productos, ${r.tratamientos} tratamientos, ${r.fijos} gastos fijos.`);
})().catch((e) => { console.error('✘', e.message); process.exitCode = 1; }).finally(cerrar);
