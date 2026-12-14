const cfg = require('./config');
const { crearApp } = require('./app');

const app = crearApp();
app.listen(cfg.port, () => {
  console.log(`estetica-api escuchando en http://localhost:${cfg.port}${cfg.basePath}`);
});
