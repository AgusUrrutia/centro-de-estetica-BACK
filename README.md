# estetica-api

API REST de App Estética (multi-salón). Node 20 + Express 5 + **MongoDB** (driver oficial). Se publica en **Vercel**.
Es un proyecto **independiente**: se despliega solo, sin el front. El front (web y Android) la consume por HTTP.

## Puesta en marcha (local)
Necesita MongoDB local (`mongodb://127.0.0.1:27017`) o cualquier `MONGODB_URI`.
```bash
npm install
cp .env.example .env              # MONGODB_URI / MONGODB_DB
npm run seed                      # carga el salón demo (Gaby) + catálogo del Excel. --reemplazar para empezar de cero
npm run dev                       # http://localhost:3001/api (recarga al guardar)
npm test                          # integración en una base aparte (centro_estetica_test) que se crea y se borra
```
Usuarios demo (contraseña `Demo1234`): `admin@estetica.local` (superadmin), `dueno@demo.local` (Gaby), `empleada@demo.local`.
El seed de demo **solo corre contra un Mongo local** (tiene contraseñas conocidas).

## Convenciones
- Prefijo `BASE_PATH` (por defecto `/api`). Todo es JSON.
- Auth: `POST /api/auth/login` → `{ token, expira_en, usuario, salon, permisos }`. Mandar `Authorization: Bearer <token>`.
  Tokens opacos guardados hasheados en `sesiones` (revocables; la baja de un usuario cierra sus sesiones; las vencidas se borran solas).
- **Multi-salón**: el `salon_id` sale del token, nunca del body/URL. El superadmin elige salón con el header `X-Salon-Id`.
- **Permisos**: `src/permisos.js` es el único lugar donde se asignan a roles (matriz provisoria). Las rutas piden
  `requiere('permiso')`. Sin `costos.ver` la API quita costos/márgenes de las respuestas.
- Errores: `{ error, detalle? }` con 400 (validación, `detalle` = campos), 401, 403, 404, 409 (duplicado/relacionado), 429, 500.
- Listados con `?limit=&offset=` (máx. 1000) y filtros por query string. Fechas `YYYY-MM-DD` / `YYYY-MM-DD HH:MM`.
- Bajas lógicas (`activo = 0`) en usuarios, productos, tratamientos, clientes y gastos fijos. `?activos=0` lista todo.
- **Stock**: solo cambia vía `services/stock.js#moverStock` (operación atómica + siempre escribe `movimientos_stock`). Stock en envases.
- Cálculos de costos/precios: `services/costos.js` (port 1:1 de `calc()`/`usoDe()` del index.html).


## Modelo en MongoDB (`src/db.js`)
- **Ids numéricos**: cada colección usa `_id` 1, 2, 3… (contador en `contadores`), y la API lo devuelve como `id`.
  Así las respuestas son las mismas que con MySQL y el front no cambió.
- **Fechas como texto** en hora de Argentina: `'YYYY-MM-DD HH:MM:SS'` / `'YYYY-MM-DD'` (se ordenan y filtran bien como texto).
- **Booleanos 0/1**, montos como números (`redondear()` donde antes había DECIMAL).
- **Embebidos**: la receta (`items`) y la composición de combos (`incluye`) van dentro de cada tratamiento; el material usado
  (`productos`) dentro de cada atención; los ítems dentro de cada compra.
- Colecciones: `salones`, `usuarios`, `sesiones`, `intentos_login` (TTL), `categorias`, `productos`, `tratamientos`,
  `gastos_fijos`, `gastos`, `clientes`, `turnos`, `atenciones`, `compras`, `movimientos_stock`, `auditoria`, `contadores`,
  `google_cuentas` (cuenta de Google de cada usuario: email, refresh token **cifrado**, permisos; nunca sale por la API).
  Los índices se crean solos al conectar (`asegurarIndices`). Valores por defecto en `DEFAULTS`.
- **Transacciones** (`tx()`): se usan si el servidor es replica set (Atlas lo es). Un Mongo local "standalone" no las
  soporta: ahí todo corre igual pero sin transacción (solo desarrollo). Las validaciones se hacen antes de escribir.
  Para probar con transacciones en local: un `mongod --replSet rs0` aparte y `MONGODB_URI=mongodb://127.0.0.1:27018/?replicaSet=rs0 npm test`.
- `db/catalogo-excel.json`: datos del Excel original (los generó `db/extraer-catalogo.js` desde el index.html legado).

## Endpoints
| Método y ruta | Permiso | Descripción |
|---|---|---|
| `GET /health` | — | Estado de la API y la base |
| `POST /auth/login` | — | `{ email, password, dispositivo? }` |
| `GET /auth/me` | token | usuario, salón (marca + parámetros), permisos |
| `POST /auth/logout` | token | revoca el token actual |
| `POST /auth/cambiar-password` | token | `{ actual, nueva }` |
| `GET/POST /salones`, `PUT /salones/:id` | superadmin | alta de salón + primer dueño `{ slug, nombre, ..., dueno:{nombre,email,password} }` |
| `GET /salon` · `PUT /salon` | token · `salon.editar` | datos, marca blanca, margen, días, redondeo |
| `GET/POST /usuarios`, `GET/PUT/DELETE /usuarios/:id`, `POST /usuarios/:id/password` | `usuarios.gestionar` | ABM de usuarios del salón |
| `GET /catalogo` | `catalogo.ver` | todo el catálogo con la forma del `S` del front (migración) |
| `GET/POST /categorias`, `PUT/DELETE /categorias/:id` | ver / `catalogo.editar` | |
| `GET/POST /productos`, `GET/PUT/DELETE /productos/:id` | ver / `catalogo.editar` | incluye costo_unidad, consumo_semanal, semanas_alcanza |
| `POST /productos/ajustar-costos` | `catalogo.editar` | `{ porcentaje }` |
| `GET/POST /tratamientos`, `GET/PUT/DELETE /tratamientos/:id` | ver / `catalogo.editar` | `items:[{producto_id,cantidad}]`, `incluye:[ids]`, `calculo` |
| `GET /tratamientos/:id/receta` | `atenciones.registrar` | productos a precargar en "Registrar atención" (combos expandidos) |
| `POST /tratamientos/:id/duplicar` · `/aumentar-precios` · `/aplicar-sugeridos` | `catalogo.editar` | |
| `GET/POST /gastos-fijos`, `PUT/DELETE /gastos-fijos/:id` | `gastos.gestionar` | presupuesto mensual |
| `GET/POST /gastos`, `PUT/DELETE /gastos/:id` | `gastos.gestionar` | gastos reales `?desde&hasta&categoria` |
| `GET/POST /clientes`, `GET/PUT/DELETE /clientes/:id` | `clientes.gestionar` | `?q=` busca nombre/teléfono/email |
| `GET/POST /turnos`, `GET/PUT/DELETE /turnos/:id` | `turnos.gestionar` | agenda. `?desde&hasta&usuario_id&cliente_id&estado=a,b`. Trae nombres y color; `fin` opcional (duración del tratamiento o 60 min); `avisos` si se superpone. Sincroniza con Google Calendar |
| `POST /turnos/:id/recordatorio` | `turnos.gestionar` | manda (o reenvía) ahora el recordatorio por Gmail: a la profesional y, si `recordar_clientes`, a la clienta. Devuelve el turno + `recordatorio{enviados,a,detalle,clientas_desactivado}` |
| `GET /turnos/profesionales` | `turnos.gestionar` | usuarios activos del salón (solo nombre, rol y color) para la agenda y "Atendió" |
| `GET /google/estado` · `POST /google/conectar` · `POST /google/completar` · `DELETE /google/conexion` | token | conexión con Google del usuario logueado (ver "Agenda con Google") |
| `POST /google/sincronizar` · `POST /google/probar-mail` | `agenda.configurar` | reenviar turnos próximos a Google · mail de prueba |
| `GET /google/callback` | — (state firmado, un solo uso) | vuelta de Google después de aceptar los permisos |
| `GET /cron/recordatorios` | `Authorization: Bearer <CRON_SECRET>` | lo llama Vercel Cron: recordatorios por Gmail |
| `GET/POST /atenciones`, `GET /atenciones/:id` | `atenciones.registrar` | sin `ver_todas` solo las propias. `productos` opcional (default receta) |
| `POST /atenciones/:id/anular` | `atenciones.anular` | devuelve el material al stock |
| `GET /stock/movimientos` · `GET /stock/alertas` | `stock.ver` | libro de movimientos / bajo mínimo |
| `POST /stock/consumo` · `POST /stock/merma` | `stock.consumir` | `{ producto_id, cantidad \| envases, motivo? }` |
| `POST /stock/ajuste` | `stock.ajustar` | `{ producto_id, stock_real, motivo? }` (recuento físico) |
| `GET/POST /compras`, `GET /compras/:id` | `compras.gestionar` | suma stock, actualiza costo, registra gasto |
| `GET /reportes/resumen` | `reportes.ver` | real: `?desde&hasta` (default mes actual) |
| `GET /reportes/proyeccion` | `reportes.ver` | estimado: lo de la pestaña Consumo |

## Despliegue en Vercel
`api/index.js` exporta la app Express como una función serverless; `vercel.json` manda todas las rutas ahí
(`/api/...` funciona igual que en local). `public/` es solo una página informativa en la raíz.

1. **MongoDB Atlas** (mismo cluster que "Gastos del mes", base aparte `centro_estetica`):
   *Network Access* debe permitir `0.0.0.0/0` (Vercel no tiene IP fija).
2. En Vercel: *Add New → Project* → importar el repo `centro-de-estetica-BACK` (Framework: Other, sin build).
   O desde esta carpeta: `npx vercel login`, `npx vercel`, `npx vercel --prod`.
3. *Settings → Environment Variables* (Production y Preview):
   - `MONGODB_URI` = la cadena de Atlas (`mongodb+srv://…`) · `MONGODB_DB` = `centro_estetica`
   - `CORS_ORIGINS` = orígenes del front, separados por coma (la web publicada y, para la app Android, `https://localhost`)
   - opcionales: `TOKEN_DIAS`, `ZONA_HORARIA`
4. Crear el primer superadmin en Atlas (desde la PC, con la cadena de Atlas):
   `MONGODB_URI="mongodb+srv://…" npm run superadmin -- <email> <contraseña>`.
   Con ese usuario se dan de alta los salones y sus dueños desde la app (pantalla Salones).
   Opcional: cargarle a un salón **vacío** el catálogo del Excel (categorías, productos con stock, tratamientos/combos, gastos fijos):
   `MONGODB_URI="mongodb+srv://…" npm run catalogo -- <slug del salón>` (no crea usuarios; se niega si el salón ya tiene datos).
5. Probar `https://<proyecto>.vercel.app/api/health` → `{"ok":true,"db":"ok"}` y poner esa URL (`…/api`) en
   `VITE_API_URL` del front (o en "Servidor" del login).

## Agenda con Google (Calendar + Gmail)
Sin configurar nada, la agenda funciona igual (sin copiar a Google). Con Google configurado:
- **Cada usuario conecta su Google** desde la Agenda (botón "Conectar Google"; OAuth con `calendar.events` + `gmail.send`).
- Cada turno se copia como **evento** al Google Calendar de la profesional asignada, si conectó el suyo. Si no, al
  calendario **del salón** (la primera dueña/encargada que conectó Google), invitando a la profesional a su **mail registrado**
  (Google le manda la invitación y le queda en su calendario). El evento lleva aviso por mail (`salones.recordatorio_min`,
  por defecto 1 día antes) y en el celular (1 h antes). Mover/editar/cancelar/borrar el turno actualiza el evento.
- **Recordatorio por Gmail** el día anterior (cron diario a las 18:00 de Argentina, `vercel.json`): a la profesional, y a la
  clienta si el salón activa `recordar_clientes` y la clienta tiene email. Sale de la cuenta de Google del salón. Si un turno se
  carga o se mueve cuando el cron que lo cubría ya pasó (ej. hoy a las 20 h para mañana a las 10), el recordatorio sale en el momento.
  Solo queda "enviado" si salió algún mail (si Google falla, se reintenta en la próxima corrida); el cron trabaja de a 5 en paralelo
  con tope de 45 s.
- Los avisos propios de Google Calendar (mail X min antes) le llegan al **dueño del calendario**; a una invitada le llegan los suyos
  por defecto — por eso existe el recordatorio por Gmail. A la invitada se le avisa por mail al crear el turno y cuando cambia el horario.
- **Seguridad de la conexión**: `state` firmado, de 10 min y de un solo uso. En la **web**, el callback devuelve el code al mismo
  navegador y éste lo completa (`POST /google/completar`) con su sesión y un nonce que solo él tiene: nadie puede "pegar" el Google
  de otra persona a su usuario. En la **app Android** (se autoriza en el navegador del celular) se exige que la cuenta de Google
  sea la del **mail registrado** del usuario.
- Baja de una usuaria o "Desconectar": se borran de su Google los eventos futuros (tienen datos de clientas), se revoca el
  permiso y esos turnos pasan al calendario del salón.
- Los emails que terminan en `.local`/`.test` (usuarios demo) no reciben nada: para avisos, cada usuario necesita un mail real.
- Código: `services/google.js` (OAuth, cifrado, Calendar, Gmail, sin librerías), `services/agenda.js` (reglas),
  `routes/turnos.js`, `routes/google.js`. Test con un Google falso: `test/agenda.test.js`.

**Configurar (una sola vez):**
1. [Google Cloud Console](https://console.cloud.google.com/) → crear un proyecto (ej. "Centro de Estética").
2. *APIs y servicios → Biblioteca*: habilitar **Google Calendar API** y **Gmail API**.
3. *Pantalla de consentimiento de OAuth*: tipo **Externo**, nombre de la app, mail de soporte; permisos
   `openid`, `email`, `.../auth/calendar.events`, `.../auth/gmail.send`. Pasarla a **En producción**
   (en "Prueba" los permisos vencen a los 7 días; sin verificar, Google muestra "app no verificada" → *Avanzado → Ir a…*, y admite hasta 100 usuarios).
4. *Credenciales → Crear credenciales → ID de cliente de OAuth* → **Aplicación web**. URI de redireccionamiento autorizado:
   `https://centro-de-estetica-back.vercel.app/api/google/callback` (y para local `http://localhost:3001/api/google/callback`).
5. En Vercel (proyecto de la API) → *Environment Variables*: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `GOOGLE_REDIRECT_URI` (la del paso 4), `GOOGLE_TOKEN_KEY` (secreto propio: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`;
   si se cambia, hay que reconectar las cuentas), `APP_URL` (URL de la web) y `CRON_SECRET` (otro secreto; Vercel lo manda solo al cron). Redeploy.
6. En la app: la dueña entra a **Agenda → Conectar Google** (queda como cuenta del salón) → "Mandarme un mail de prueba".
   Después cada empleada puede conectar el suyo.

Notas: el plan Hobby de Vercel corre el cron una vez por día (por eso el recordatorio es "del día anterior"); el aviso
exacto (X minutos antes) lo hace Google Calendar. Para probar el cron a mano:
`curl -H "Authorization: Bearer <CRON_SECRET>" https://<api>/api/cron/recordatorios`.

## Notas
El freno de fuerza bruta del login se guarda en la base (`intentos_login`), así funciona entre invocaciones.
`MOSTRAR_ERRORES=1` solo en desarrollo.
