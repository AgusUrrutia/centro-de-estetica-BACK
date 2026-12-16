// Extrae los datos del Excel original (el `SEED` del index.html legado) a db/catalogo-excel.json, que es lo que
// carga db/seed.js. El index.html NO está en este repo: se lee de ../../index.html (carpeta de trabajo local).
// Solo hace falta correrlo si cambian esos datos.  Uso: node db/extraer-catalogo.js [ruta/index.html]
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', '..', 'index.html'), 'utf8');
const m = html.match(/const SEED = (\(\(\) => \{[\s\S]*?\n\}\)\(\));/);
if (!m) throw new Error('No encontré "const SEED" en index.html');
const SEED = eval(m[1]);
fs.writeFileSync(path.join(__dirname, 'catalogo-excel.json'), JSON.stringify(SEED, null, 1) + '\n', 'utf8');
console.log(`catalogo-excel.json: ${SEED.productos.length} productos, ${SEED.tratamientos.length} tratamientos, ${SEED.fijos.length} gastos fijos`);
