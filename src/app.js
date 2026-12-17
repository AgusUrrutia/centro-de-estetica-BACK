const express = require('express');
const cors = require('cors');
const cfg = require('./config');
const { listo } = require('./db');
const { HttpError } = require('./util');
const { autenticar, requiereSalon } = require('./auth');
const s = require('./routes/simples');

function crearApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true); // req.ip correcto detrás de Vercel / un proxy
  app.use(cors({
    origin: cfg.corsOrigins === '*' ? true : cfg.corsOrigins.split(',').map((x) => x.trim()),
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Salon-Id'],
  }));
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  // Conexión a MongoDB (se abre una vez y se reutiliza; en Vercel, entre invocaciones del mismo proceso)
  api.use(async (req, res, next) => { await listo(); next(); });

  // ---- Públicas ----
  api.get('/health', async (req, res) => {
    const { db } = await listo();
    await db.command({ ping: 1 });
    res.json({ ok: true, db: 'ok' });
  });
  api.use('/auth', require('./routes/auth')); // /auth/login es pública; el resto del router pide token
  api.get('/google/callback', require('./routes/google').callback); // Google vuelve acá después de dar permisos
  // Recordatorios por Gmail: lo llama Vercel Cron (vercel.json) con Authorization: Bearer <CRON_SECRET>
  api.get('/cron/recordatorios', async (req, res) => {
    if (!cfg.cronSecret) throw new HttpError(503, 'Falta configurar CRON_SECRET');
    const dado = Buffer.from(req.get('authorization') || ''), esperado = Buffer.from(`Bearer ${cfg.cronSecret}`);
    if (dado.length !== esperado.length || !require('crypto').timingSafeEqual(dado, esperado)) throw new HttpError(401, 'No autorizado');
    res.json(await require('./services/agenda').enviarRecordatorios());
  });

  // ---- Requieren token ----
  api.use(autenticar);
  api.use('/salones', require('./routes/salones')); // superadmin

  // ---- Requieren token + salón ----
  api.use(requiereSalon);
  api.use('/salon', require('./routes/salon'));
  api.use('/usuarios', require('./routes/usuarios'));
  api.use('/catalogo', require('./routes/catalogo'));
  api.use('/categorias', require('./routes/categorias'));
  api.use('/productos', require('./routes/productos'));
  api.use('/tratamientos', require('./routes/tratamientos'));
  api.use('/gastos-fijos', s.gastosFijos);
  api.use('/gastos', s.gastos);
  api.use('/clientes', s.clientes);
  api.use('/turnos', require('./routes/turnos'));
  api.use('/google', require('./routes/google'));
  api.use('/atenciones', require('./routes/atenciones'));
  api.use('/stock', require('./routes/stock'));
  api.use('/compras', require('./routes/compras'));
  api.use('/reportes', require('./routes/reportes'));

  app.use(cfg.basePath || '/', api);

  app.use((req, res) => res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.path}` }));

  // Manejo de errores: siempre { error, detalle? }
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, detalle: err.detalle });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'El cuerpo no es JSON válido' });
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Ya existe un registro con esos datos', detalle: Object.keys(err.keyValue || {}).join(', ') || undefined });
    }
    console.error(new Date().toISOString(), req.method, req.originalUrl, err);
    if (/MongoServerSelectionError|MongoNetworkError/.test(err.name)) {
      return res.status(503).json({ error: 'No se pudo conectar con la base de datos', detalle: cfg.mostrarErrores ? err.message : undefined });
    }
    res.status(500).json({ error: 'Error interno del servidor', detalle: cfg.mostrarErrores ? err.message : undefined });
  });

  return app;
}

module.exports = { crearApp };
