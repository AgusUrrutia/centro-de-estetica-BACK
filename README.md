# estetica-api

API REST de App Estética (multi-salón). Node 20 + Express 5 + MariaDB/MySQL (mysql2).
Es un proyecto **independiente**: se despliega solo, sin el front. El front (web y Android) la consume por HTTP.

## Puesta en marcha
```bash
cd api
npm install
cp .env.example .env        # completar datos de la base
npm run dev                 # recarga al guardar (node --watch)
npm start                   # producción
npm test                    # integración contra la base del .env (crea y borra un salón de prueba)
```
La base se crea con los scripts de `db/` (**`schema.sql` hace `DROP DATABASE estetica`**):
```bash
mysql -u root < db/schema.sql
mysql -u root --default-character-set=utf8mb4 < db/seed.sql
```
`db/generar_seed.js` regenera `seed.sql` desde el index.html original (no incluido en este repo).
Usuarios demo (contraseña `Demo1234`): `admin@estetica.local` (superadmin), `dueno@demo.local`, `empleada@demo.local`.

## Convenciones
- Prefijo `BASE_PATH` (por defecto `/api`). Todo es JSON.
- Auth: `POST /api/auth/login` → `{ token, expira_en, usuario, salon, permisos }`. Mandar `Authorization: Bearer <token>`.
  Tokens opacos guardados hasheados en `sesiones` (revocables; la baja de un usuario cierra sus sesiones).
- **Multi-salón**: el `salon_id` sale del token, nunca del body/URL. El superadmin elige salón con el header `X-Salon-Id`.
- **Permisos**: `src/permisos.js` es el único lugar donde se asignan a roles (matriz provisoria). Las rutas piden
  `requiere('permiso')`. Sin `costos.ver` la API quita costos/márgenes de las respuestas.
- Errores: `{ error, detalle? }` con 400 (validación, `detalle` = campos), 401, 403, 404, 409 (duplicado/relacionado), 429, 500.
- Listados con `?limit=&offset=` (máx. 1000) y filtros por query string. Fechas `YYYY-MM-DD` / `YYYY-MM-DD HH:MM`.
- Bajas lógicas (`activo = 0`) en usuarios, productos, tratamientos, clientes y gastos fijos. `?activos=0` lista todo.
- **Stock**: solo cambia vía `services/stock.js#moverStock` (siempre escribe `movimientos_stock`). Stock en envases.
- Cálculos de costos/precios: `services/costos.js` (port 1:1 de `calc()`/`usoDe()` del index.html).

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
| `GET/POST /turnos`, `GET/PUT/DELETE /turnos/:id` | `turnos.gestionar` | `?desde&hasta&usuario_id&estado` |
| `GET/POST /atenciones`, `GET /atenciones/:id` | `atenciones.registrar` | sin `ver_todas` solo las propias. `productos` opcional (default receta) |
| `POST /atenciones/:id/anular` | `atenciones.anular` | devuelve el material al stock |
| `GET /stock/movimientos` · `GET /stock/alertas` | `stock.ver` | libro de movimientos / bajo mínimo |
| `POST /stock/consumo` · `POST /stock/merma` | `stock.consumir` | `{ producto_id, cantidad \| envases, motivo? }` |
| `POST /stock/ajuste` | `stock.ajustar` | `{ producto_id, stock_real, motivo? }` (recuento físico) |
| `GET/POST /compras`, `GET /compras/:id` | `compras.gestionar` | suma stock, actualiza costo, registra gasto |
| `GET /reportes/resumen` | `reportes.ver` | real: `?desde&hasta` (default mes actual) |
| `GET /reportes/proyeccion` | `reportes.ver` | estimado: lo de la pestaña Consumo |

## Despliegue
- Cualquier host con Node ≥ 20 (VPS con pm2/systemd, Railway, Render...). Variables en `.env` o en el panel del host.
- Detrás de un proxy (nginx/Apache) con HTTPS; `trust proxy` ya está activo.
- En producción: `CORS_ORIGINS` con los orígenes reales del front (incluir `capacitor://localhost` y `http://localhost` para la app Android),
  usuario de base propio (no root) y cambiar las contraseñas demo.
- El freno de fuerza bruta del login es en memoria: con varias instancias, moverlo a la base o a Redis.
