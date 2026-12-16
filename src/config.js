require('dotenv').config({ quiet: true });

const env = (k, def) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : def);

module.exports = {
  port: Number(env('PORT', 3001)),
  basePath: env('BASE_PATH', '/api').replace(/\/+$/, ''),
  mongo: {
    // Local para desarrollo; en Vercel, la cadena de MongoDB Atlas (variable de entorno del proyecto)
    uri: env('MONGODB_URI', 'mongodb://127.0.0.1:27017'),
    db: env('MONGODB_DB', 'centro_estetica'),
  },
  tokenDias: Number(env('TOKEN_DIAS', 30)),
  corsOrigins: env('CORS_ORIGINS', '*'),
  zonaHoraria: env('ZONA_HORARIA', 'America/Argentina/Buenos_Aires'),
  mostrarErrores: env('MOSTRAR_ERRORES', '0') === '1',
};
