# Contexto para agentes — API de App Estética (repo centro-de-estetica-BACK)

API REST de una app de gestión para **centros de estética multi-salón** (marca blanca): agenda de turnos con Google Calendar/Gmail,
atenciones con material usado, stock, compras, costos y precios, gastos, reportes, clientas y usuarios.
El front (Vue 3, web + Android con Capacitor) está en otro repo: **centro-de-estetica-FRONT**. Este repo es autocontenido.
Detalle técnico (modelo, endpoints, despliegue, Google): **`README.md`**.

## Lo esencial
- Node 20 + Express 5 + driver `mongodb` 6 + zod 4. Producción: **Vercel** (https://centro-de-estetica-back.vercel.app/api) + **MongoDB Atlas** (base `centro_estetica`).
- Multi-salón: **todo dato de negocio se filtra por `salon_id` del token (`req.salonId`), nunca del body**. Superadmin elige salón con `X-Salon-Id`.
- Permisos: **solo en `src/permisos.js`** (provisorios; el dueño del producto aún no los definió). Las rutas piden `requiere('permiso')`.
  Sin `costos.ver` se quitan los costos de las respuestas.
- Stock: **nunca cambiar `productos.stock` sin escribir un movimiento** → usar `services/stock.js#moverStock`.
- Atenciones no se editan: se anulan (movimientos inversos) y se recargan.
- Ids numéricos por colección (`contadores`), devueltos como `id`. Fechas = texto `'YYYY-MM-DD HH:MM:SS'` en hora de Argentina. Booleanos 0/1.
- Si cambia el modelo: `DEFAULTS` e índices en `src/db.js`, `db/seed.js` y el README.
- Agenda/Google: `routes/turnos.js`, `routes/google.js`, `services/google.js` (OAuth/Calendar/Gmail con fetch, tokens cifrados),
  `services/agenda.js` (reglas de sincronización y recordatorios), cron diario en `vercel.json`. Sin `GOOGLE_*` la agenda anda sin Google.
- Español rioplatense en código de negocio, colecciones, campos y mensajes.

## Comandos
- `npm run dev` (:3001, prefijo `/api`) · `npm test` (MongoDB local; bases `centro_estetica_test*` temporales; 24 tests)
- `npm run seed -- --reemplazar` (demo local; **se niega contra Atlas**) · `npm run superadmin -- <email> <pass>` · `npm run catalogo -- <slug>`

## No hacer
- No commitear `.env` ni credenciales (la cadena de Atlas vive fuera del repo).
- No correr el seed de demo contra Atlas (usuarios con contraseña conocida).
- No importar nada de fuera de esta carpeta (se despliega sola).
