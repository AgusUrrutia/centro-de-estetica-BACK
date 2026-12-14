require('dotenv').config({ quiet: true });

const env = (k, def) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : def);

module.exports = {
  port: Number(env('PORT', 3001)),
  basePath: env('BASE_PATH', '/api').replace(/\/+$/, ''),
  db: {
    host: env('DB_HOST', '127.0.0.1'),
    port: Number(env('DB_PORT', 3306)),
    user: env('DB_USER', 'root'),
    password: env('DB_PASSWORD', ''),
    database: env('DB_NAME', 'estetica'),
    timezone: env('DB_TIMEZONE', '-03:00'),
  },
  tokenDias: Number(env('TOKEN_DIAS', 30)),
  corsOrigins: env('CORS_ORIGINS', '*'),
  zonaHoraria: env('ZONA_HORARIA', 'America/Argentina/Buenos_Aires'),
};
