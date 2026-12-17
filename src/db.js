// Conexión a MongoDB (Atlas en producción, local en desarrollo) y helpers de acceso.
//
// Convenciones del modelo (ver README):
// - Cada colección de negocio usa `_id` NUMÉRICO (contador en `contadores`), así la API sigue devolviendo
//   ids 1, 2, 3… como con MySQL y el front no cambia. Hacia afuera `_id` se devuelve como `id` (ver `doc()`).
// - Fechas como texto en hora del negocio: 'YYYY-MM-DD HH:MM:SS' (datetime) o 'YYYY-MM-DD' (fecha).
//   Se comparan bien como texto, y son exactamente lo que devolvía la API con MySQL.
// - Booleanos como 0/1 (igual que antes).
// - Todas las funciones que escriben reciben `s` = sesión de la transacción (o null) y la pasan con `ses(s)`.
const { MongoClient } = require('mongodb');
const cfg = require('./config');
const { ahora, noEncontrado } = require('./util');

// En Vercel el proceso se reutiliza entre invocaciones: la conexión se guarda en global
let estado = global._esteticaMongo || null;

async function conectar() {
  if (!estado) {
    estado = (async () => {
      const cliente = new MongoClient(cfg.mongo.uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000 });
      await cliente.connect();
      const db = cliente.db(cfg.mongo.db);
      // Las transacciones necesitan replica set (Atlas lo es). Un Mongo local "standalone" no las soporta:
      // ahí se corre sin transacción (solo desarrollo).
      const hola = await db.admin().command({ hello: 1 });
      const conTx = Boolean(hola.setName || hola.msg === 'isdbgrid');
      await asegurarIndices(db);
      return { cliente, db, conTx };
    })().catch((e) => { estado = null; global._esteticaMongo = null; throw e; });
    global._esteticaMongo = estado;
  }
  return estado;
}

let actual = null; // { cliente, db, conTx } ya resuelto (para col() sincrónico)
async function listo() { actual = await conectar(); return actual; }

function col(nombre) {
  if (!actual) throw new Error('Base de datos sin conectar: falta await listo()');
  return actual.db.collection(nombre);
}

async function cerrar() {
  if (estado) { const e = await estado; await e.cliente.close(); }
  estado = null; actual = null; global._esteticaMongo = null;
}

/** Opciones con la sesión de la transacción (si hay). */
const ses = (s, o = {}) => (s ? { ...o, session: s } : o);

/** Corre `fn(s)` dentro de una transacción (reintenta sola ante conflictos). Sin replica set, sin transacción. */
async function tx(fn) {
  const e = await listo();
  if (!e.conTx) return fn(null);
  const s = e.cliente.startSession();
  try {
    let r;
    await s.withTransaction(async () => { r = await fn(s); });
    return r;
  } finally {
    await s.endSession();
  }
}

/** Próximo id numérico de una colección. */
async function siguienteId(nombre, s) {
  const r = await col('contadores').findOneAndUpdate({ _id: nombre }, { $inc: { n: 1 } }, ses(s, { upsert: true, returnDocument: 'after' }));
  return r.n;
}

// Valores por defecto de cada colección (los DEFAULT del viejo schema.sql)
const DEFAULTS = {
  salones: {
    razon_social: null, cuit: null, telefono: null, email: null, direccion: null, logo_url: null,
    color_primario: '#b4517a', color_suave: '#f6e3eb', margen_objetivo: 50, dias_mes: 20, dias_semana: 5,
    redondeo: 500, moneda: 'ARS', zona_horaria: 'America/Argentina/Buenos_Aires', activo: 1,
    recordatorio_min: 1440, recordar_clientes: 0, // agenda: aviso por mail de Google Calendar (minutos antes) y mail a las clientas
  },
  usuarios: {
    salon_id: null, apellido: null, rol: 'empleado', telefono: null, dni: null, comision_pct: 0, color_agenda: null,
    activo: 1, debe_cambiar_pass: 0, ultimo_acceso: null,
  },
  categorias: { orden: 0, activo: 1 },
  productos: {
    categoria_id: null, codigo: null, presentacion: 'Unidad', contenido: 1, medida: 'usos', costo: 0, stock: 0,
    stock_minimo: 0, observaciones: null, activo: 1,
  },
  tratamientos: {
    categoria_id: null, codigo: null, tipo: 'individual', precio: 0, extra: 0, por_semana: 0, duracion_min: null,
    activo: 1, orden: 0, items: [], incluye: [],
  },
  gastos_fijos: { detalle: null, monto: 0, observaciones: null, activo: 1, orden: 0 },
  gastos: { usuario_id: null, gasto_fijo_id: null, compra_id: null, detalle: null, medio_pago: 'efectivo', comprobante_url: null },
  clientes: { apellido: null, telefono: null, email: null, fecha_nac: null, notas: null, activo: 1 },
  turnos: { cliente_id: null, usuario_id: null, tratamiento_id: null, estado: 'reservado', notas: null, creado_por: null, recordatorio_enviado_en: null },
};
const SIN_CREADO_EN = new Set(['categorias', 'gastos_fijos', 'movimientos_stock']);
const CON_ACTUALIZADO_EN = new Set(['salones', 'usuarios', 'productos', 'tratamientos']);

/** Inserta un documento con id numérico, defaults y fechas de auditoría. Devuelve el id. */
async function insertar(nombre, datos, s) {
  const id = await siguienteId(nombre, s);
  const t = ahora();
  const d = { _id: id, ...(DEFAULTS[nombre] || {}), ...datos };
  if (!SIN_CREADO_EN.has(nombre) && d.creado_en === undefined) d.creado_en = t;
  if (CON_ACTUALIZADO_EN.has(nombre)) d.actualizado_en = t;
  await col(nombre).insertOne(d, ses(s));
  return id;
}

/** $set para un update: agrega actualizado_en donde corresponde. */
const cambios = (nombre, d) => (CON_ACTUALIZADO_EN.has(nombre) ? { ...d, actualizado_en: ahora() } : d);

/** Documento de Mongo → objeto para la API (`_id` → `id`, primero). */
function doc(d) {
  if (!d) return d;
  const { _id, ...resto } = d;
  return { id: _id, ...resto };
}

/** Busca un documento del salón por id o lanza 404 (devuelve el documento con `id`). */
async function porId(nombre, id, salonId, que, s) {
  const d = await col(nombre).findOne({ _id: Number(id), salon_id: salonId }, ses(s));
  if (!d) throw noEncontrado(que);
  return doc(d);
}

/** Map id → documento, para "joins" en memoria (nombres de tratamientos, empleadas, clientes…). */
async function mapaPorId(nombre, ids, proyeccion, s) {
  const lista = [...new Set(ids.filter((x) => x != null))];
  if (!lista.length) return new Map();
  const filas = await col(nombre).find({ _id: { $in: lista } }, ses(s, { projection: proyeccion })).toArray();
  return new Map(filas.map((f) => [f._id, f]));
}

// Orden "humano" (sin distinguir mayúsculas ni acentos), como la collation de MySQL
const ES = { locale: 'es', strength: 1 };

async function asegurarIndices(db) {
  const c = (n) => db.collection(n);
  const conCodigo = { unique: true, partialFilterExpression: { codigo: { $type: 'string' } } };
  await Promise.all([
    c('salones').createIndex({ slug: 1 }, { unique: true }),
    c('usuarios').createIndex({ email: 1 }, { unique: true }),
    c('usuarios').createIndex({ salon_id: 1 }),
    c('sesiones').createIndex({ token_hash: 1 }, { unique: true }),
    c('sesiones').createIndex({ usuario_id: 1 }),
    c('sesiones').createIndex({ vence: 1 }, { expireAfterSeconds: 0 }), // borra solas las sesiones vencidas
    c('intentos_login').createIndex({ email: 1, fecha: 1 }),
    c('intentos_login').createIndex({ fecha: 1 }, { expireAfterSeconds: 24 * 60 * 60 }),
    c('categorias').createIndex({ salon_id: 1, nombre: 1 }, { unique: true, collation: ES }),
    c('productos').createIndex({ salon_id: 1, codigo: 1 }, conCodigo),
    c('productos').createIndex({ salon_id: 1, activo: 1 }),
    c('tratamientos').createIndex({ salon_id: 1, codigo: 1 }, conCodigo),
    c('tratamientos').createIndex({ salon_id: 1, orden: 1 }),
    c('gastos_fijos').createIndex({ salon_id: 1, orden: 1 }),
    c('gastos').createIndex({ salon_id: 1, fecha: -1 }),
    c('clientes').createIndex({ salon_id: 1, activo: 1 }),
    c('turnos').createIndex({ salon_id: 1, inicio: 1 }),
    c('turnos').createIndex({ salon_id: 1, usuario_id: 1, inicio: 1 }),
    c('google_cuentas').createIndex({ usuario_id: 1 }, { unique: true }),
    c('google_cuentas').createIndex({ salon_id: 1, estado: 1 }),
    c('google_estados').createIndex({ vence: 1 }, { expireAfterSeconds: 0 }), // "state" de OAuth ya usados (un solo uso)
    c('turnos').createIndex({ 'google.cuenta_id': 1 }, { sparse: true }),
    c('atenciones').createIndex({ salon_id: 1, fecha: -1 }),
    c('atenciones').createIndex({ salon_id: 1, usuario_id: 1, fecha: -1 }),
    c('compras').createIndex({ salon_id: 1, fecha: -1 }),
    c('movimientos_stock').createIndex({ salon_id: 1, producto_id: 1, fecha: -1 }),
    c('movimientos_stock').createIndex({ salon_id: 1, fecha: -1 }),
    c('auditoria').createIndex({ salon_id: 1, fecha: -1 }),
  ]);
}

module.exports = { conectar, listo, col, cerrar, ses, tx, siguienteId, insertar, cambios, doc, porId, mapaPorId, ES, DEFAULTS };
