// Crea (o actualiza la contraseña de) un superadmin: el usuario que da de alta los salones y sus dueños.
// Sirve para la base de producción (Atlas), donde no se carga el seed de demostración.
//
//   npm run superadmin -- <email> <contraseña>        (usa MONGODB_URI / MONGODB_DB del .env o del entorno)
const bcrypt = require('bcryptjs');
const cfg = require('../src/config');
const { listo, col, insertar, cerrar } = require('../src/db');
const { ahora } = require('../src/util');

(async () => {
  const [email, password] = process.argv.slice(2);
  if (!email || !password) throw new Error('Uso: npm run superadmin -- <email> <contraseña>');
  if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
  await listo();
  const mail = email.trim().toLowerCase();
  const hash = await bcrypt.hash(password, 10);
  const existe = await col('usuarios').findOne({ email: mail });
  if (existe) {
    if (existe.rol !== 'superadmin') throw new Error(`${mail} ya existe y no es superadmin`);
    await col('usuarios').updateOne({ _id: existe._id }, { $set: { password_hash: hash, activo: 1, actualizado_en: ahora() } });
    console.log(`Superadmin ${mail}: contraseña actualizada (base "${cfg.mongo.db}").`);
  } else {
    await insertar('usuarios', { salon_id: null, nombre: 'Super', apellido: 'Admin', email: mail, password_hash: hash, rol: 'superadmin' });
    console.log(`Superadmin ${mail} creado (base "${cfg.mongo.db}").`);
  }
})().catch((e) => { console.error('✘', e.message); process.exitCode = 1; }).finally(cerrar);
