// Entrada para Vercel: toda la API es una sola función serverless con la app Express.
// vercel.json reescribe cualquier ruta hacia acá y Express resuelve /api/... como en local.
// En local se usa src/server.js (npm run dev).
const { crearApp } = require('../src/app');

module.exports = crearApp();
