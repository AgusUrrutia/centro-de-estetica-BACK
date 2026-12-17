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

  // URL pública del front (links en los mails de recordatorio). Ej. https://centro-de-estetica-front.vercel.app
  appUrl: env('APP_URL', '').replace(/\/+$/, ''),
  // Clave que manda Vercel Cron (Authorization: Bearer <CRON_SECRET>) para /api/cron/recordatorios
  cronSecret: env('CRON_SECRET', ''),

  // Google (agenda en Google Calendar + recordatorios por Gmail). Ver "Google" en README.md.
  google: {
    clientId: env('GOOGLE_CLIENT_ID', ''),
    clientSecret: env('GOOGLE_CLIENT_SECRET', ''),
    // Debe estar cargada tal cual en la consola de Google: https://<api>/api/google/callback
    redirectUri: env('GOOGLE_REDIRECT_URI', ''),
    // Secreto propio (cualquier texto largo y aleatorio): cifra los tokens de Google guardados en la base y firma el "state"
    clave: env('GOOGLE_TOKEN_KEY', ''),
    // Endpoints (solo se cambian en los tests, para apuntar a un Google falso)
    authUrl: env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
    tokenUrl: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    revokeUrl: env('GOOGLE_REVOKE_URL', 'https://oauth2.googleapis.com/revoke'),
    calendarUrl: env('GOOGLE_CALENDAR_URL', 'https://www.googleapis.com/calendar/v3'),
    gmailUrl: env('GOOGLE_GMAIL_URL', 'https://gmail.googleapis.com/gmail/v1'),
  },
};
