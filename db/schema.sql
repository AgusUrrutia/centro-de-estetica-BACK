-- =====================================================================
-- App Estética · Esquema de base de datos (MariaDB 10.4 / MySQL 8)
-- Multi-salón ("plantilla"): cada fila de negocio cuelga de salon_id.
-- Ejecutar: mysql -u root < db/schema.sql   (luego db/seed.sql)
-- =====================================================================

DROP DATABASE IF EXISTS estetica;
CREATE DATABASE estetica CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE estetica;

-- ---------------------------------------------------------------------
-- 1. Salones (tenants) + parámetros de cálculo + marca blanca
-- ---------------------------------------------------------------------
CREATE TABLE salones (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug            VARCHAR(60)  NOT NULL UNIQUE,          -- identificador corto (urls, subdominio futuro)
  nombre          VARCHAR(120) NOT NULL,                 -- se muestra en el header ("✿ Centro de Estética")
  razon_social    VARCHAR(150) NULL,
  cuit            VARCHAR(20)  NULL,
  telefono        VARCHAR(40)  NULL,
  email           VARCHAR(120) NULL,
  direccion       VARCHAR(200) NULL,
  -- Marca blanca: el front toma estos valores para --accent, --accent-soft y el logo
  logo_url        VARCHAR(255) NULL,
  color_primario  CHAR(7)      NOT NULL DEFAULT '#b4517a',
  color_suave     CHAR(7)      NOT NULL DEFAULT '#f6e3eb',
  -- Parámetros que hoy están en S.config del index.html
  margen_objetivo DECIMAL(5,2) NOT NULL DEFAULT 50,      -- %
  dias_mes        TINYINT UNSIGNED NOT NULL DEFAULT 20,
  dias_semana     TINYINT UNSIGNED NOT NULL DEFAULT 5,
  redondeo        INT UNSIGNED NOT NULL DEFAULT 500,
  moneda          CHAR(3)      NOT NULL DEFAULT 'ARS',
  zona_horaria    VARCHAR(40)  NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 2. Usuarios (ABM) y sesiones
--    rol: superadmin = dueño de la plataforma (salon_id NULL, ve todos los salones)
--         dueno      = dueño/a del salón, acceso total a su salón
--         encargado  = como dueño pero sin ABM de usuarios ni datos del salón
--         empleado   = carga atenciones, consumo de material, ve stock; NO ve costos/márgenes/gastos fijos
-- ---------------------------------------------------------------------
CREATE TABLE usuarios (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NULL,
  nombre          VARCHAR(80)  NOT NULL,
  apellido        VARCHAR(80)  NULL,
  email           VARCHAR(120) NOT NULL UNIQUE,          -- login (único global → no hace falta elegir salón al entrar)
  password_hash   VARCHAR(255) NOT NULL,                 -- password_hash() de PHP (bcrypt)
  rol             ENUM('superadmin','dueno','encargado','empleado') NOT NULL DEFAULT 'empleado',
  telefono        VARCHAR(40)  NULL,
  dni             VARCHAR(20)  NULL,
  comision_pct    DECIMAL(5,2) NOT NULL DEFAULT 0,       -- % sobre el precio cobrado en sus atenciones
  color_agenda    CHAR(7)      NULL,
  activo          TINYINT(1)   NOT NULL DEFAULT 1,       -- baja lógica (nunca borrar: hay atenciones que la referencian)
  debe_cambiar_pass TINYINT(1) NOT NULL DEFAULT 0,       -- forzar cambio al primer ingreso (alta por el dueño)
  ultimo_acceso   DATETIME     NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_usuarios_salon FOREIGN KEY (salon_id) REFERENCES salones(id),
  KEY ix_usuarios_salon (salon_id, activo)
) ENGINE=InnoDB;

-- Tokens Bearer opacos (sirven igual para web y app Android). Se guarda el SHA-256, nunca el token.
CREATE TABLE sesiones (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id      INT UNSIGNED NOT NULL,
  token_hash      CHAR(64)     NOT NULL UNIQUE,
  dispositivo     VARCHAR(150) NULL,                     -- user-agent / "android"
  ip              VARCHAR(45)  NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_en       DATETIME     NOT NULL,
  revocado        TINYINT(1)   NOT NULL DEFAULT 0,
  CONSTRAINT fk_sesiones_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  KEY ix_sesiones_usuario (usuario_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 3. Catálogo: categorías, productos (insumos), tratamientos y combos
-- ---------------------------------------------------------------------
CREATE TABLE categorias (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  nombre          VARCHAR(80)  NOT NULL,                 -- Manicuría, Pestañas y Cejas, ...
  orden           SMALLINT     NOT NULL DEFAULT 0,
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  CONSTRAINT fk_categorias_salon FOREIGN KEY (salon_id) REFERENCES salones(id),
  UNIQUE KEY ux_categorias (salon_id, nombre)
) ENGINE=InnoDB;

CREATE TABLE productos (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  categoria_id    INT UNSIGNED NULL,
  codigo          VARCHAR(40)  NULL,                     -- id corto del seed ('primer','base'...) o código de barras
  nombre          VARCHAR(150) NOT NULL,
  presentacion    VARCHAR(40)  NOT NULL DEFAULT 'Unidad',-- Unidad, Caja, Kit, Litro, Pote...
  contenido       DECIMAL(12,3) NOT NULL DEFAULT 1,      -- "Rinde": cuánto trae un envase, en `medida`
  medida          VARCHAR(20)  NOT NULL DEFAULT 'usos',  -- usos, porciones, ml, g, unidades, tips...
  costo           DECIMAL(12,2) NOT NULL DEFAULT 0,      -- costo de UN envase (último costo de compra)
  stock           DECIMAL(12,4) NOT NULL DEFAULT 0,      -- en ENVASES (admite fracción: 1 uso de 30 = 0,0333)
  stock_minimo    DECIMAL(12,4) NOT NULL DEFAULT 0,      -- alerta de reposición (en envases)
  observaciones   VARCHAR(255) NULL,                     -- PAO, vencimiento, etc.
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_productos_salon     FOREIGN KEY (salon_id)     REFERENCES salones(id),
  CONSTRAINT fk_productos_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
  UNIQUE KEY ux_productos_codigo (salon_id, codigo),
  KEY ix_productos_salon (salon_id, activo)
) ENGINE=InnoDB;

CREATE TABLE tratamientos (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  categoria_id    INT UNSIGNED NULL,
  codigo          VARCHAR(40)  NULL,                     -- id del seed ('t_semi', 't_c1'...)
  nombre          VARCHAR(150) NOT NULL,
  tipo            ENUM('individual','combo') NOT NULL DEFAULT 'individual',
  precio          DECIMAL(12,2) NOT NULL DEFAULT 0,      -- 0 = sin precio cargado
  extra           DECIMAL(12,2) NOT NULL DEFAULT 0,      -- "otros costos por atención"
  por_semana      DECIMAL(8,2) NOT NULL DEFAULT 0,       -- atenciones estimadas por semana (para proyecciones)
  duracion_min    SMALLINT UNSIGNED NULL,                -- para agenda/turnos
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  orden           SMALLINT     NOT NULL DEFAULT 0,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_tratamientos_salon     FOREIGN KEY (salon_id)     REFERENCES salones(id),
  CONSTRAINT fk_tratamientos_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE SET NULL,
  UNIQUE KEY ux_tratamientos_codigo (salon_id, codigo),
  KEY ix_tratamientos_salon (salon_id, activo)
) ENGINE=InnoDB;

-- "Receta": qué productos y cuánto usa UNA atención (t.items en el index.html)
CREATE TABLE tratamiento_productos (
  tratamiento_id  INT UNSIGNED NOT NULL,
  producto_id     INT UNSIGNED NOT NULL,
  cantidad        DECIMAL(10,3) NOT NULL DEFAULT 1,      -- en la `medida` del producto
  PRIMARY KEY (tratamiento_id, producto_id),
  CONSTRAINT fk_tp_tratamiento FOREIGN KEY (tratamiento_id) REFERENCES tratamientos(id) ON DELETE CASCADE,
  CONSTRAINT fk_tp_producto    FOREIGN KEY (producto_id)    REFERENCES productos(id)    ON DELETE CASCADE
) ENGINE=InnoDB;

-- Combos: qué tratamientos individuales incluye (t.incluye en el index.html)
CREATE TABLE combo_tratamientos (
  combo_id        INT UNSIGNED NOT NULL,
  tratamiento_id  INT UNSIGNED NOT NULL,
  PRIMARY KEY (combo_id, tratamiento_id),
  CONSTRAINT fk_ct_combo       FOREIGN KEY (combo_id)       REFERENCES tratamientos(id) ON DELETE CASCADE,
  CONSTRAINT fk_ct_tratamiento FOREIGN KEY (tratamiento_id) REFERENCES tratamientos(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 4. Gastos fijos (presupuesto mensual) y gastos reales
-- ---------------------------------------------------------------------
CREATE TABLE gastos_fijos (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  categoria       VARCHAR(80)  NOT NULL,                 -- Alquiler, Luz, Gas...
  detalle         VARCHAR(150) NULL,
  monto           DECIMAL(12,2) NOT NULL DEFAULT 0,      -- costo mensual estimado
  observaciones   VARCHAR(255) NULL,
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  orden           SMALLINT     NOT NULL DEFAULT 0,
  CONSTRAINT fk_gastos_fijos_salon FOREIGN KEY (salon_id) REFERENCES salones(id)
) ENGINE=InnoDB;

-- Gastos efectivamente pagados (pago del alquiler de noviembre, compra de insumos, etc.)
CREATE TABLE gastos (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  usuario_id      INT UNSIGNED NULL,                     -- quién lo cargó
  gasto_fijo_id   INT UNSIGNED NULL,                     -- si corresponde a un gasto fijo presupuestado
  compra_id       INT UNSIGNED NULL,                     -- si se generó desde una compra de insumos
  fecha           DATE         NOT NULL,
  categoria       VARCHAR(80)  NOT NULL,
  detalle         VARCHAR(200) NULL,
  monto           DECIMAL(12,2) NOT NULL,
  medio_pago      ENUM('efectivo','transferencia','debito','credito','mercadopago','otro') NOT NULL DEFAULT 'efectivo',
  comprobante_url VARCHAR(255) NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_gastos_salon      FOREIGN KEY (salon_id)      REFERENCES salones(id),
  CONSTRAINT fk_gastos_usuario    FOREIGN KEY (usuario_id)    REFERENCES usuarios(id),
  CONSTRAINT fk_gastos_gasto_fijo FOREIGN KEY (gasto_fijo_id) REFERENCES gastos_fijos(id) ON DELETE SET NULL,
  KEY ix_gastos_fecha (salon_id, fecha)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 5. Clientes y agenda
-- ---------------------------------------------------------------------
CREATE TABLE clientes (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  nombre          VARCHAR(80)  NOT NULL,
  apellido        VARCHAR(80)  NULL,
  telefono        VARCHAR(40)  NULL,
  email           VARCHAR(120) NULL,
  fecha_nac       DATE         NULL,
  notas           TEXT         NULL,                     -- alergias, preferencias, ficha
  activo          TINYINT(1)   NOT NULL DEFAULT 1,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_clientes_salon FOREIGN KEY (salon_id) REFERENCES salones(id),
  KEY ix_clientes_nombre (salon_id, apellido, nombre),
  KEY ix_clientes_tel (salon_id, telefono)
) ENGINE=InnoDB;

CREATE TABLE turnos (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  cliente_id      INT UNSIGNED NULL,
  usuario_id      INT UNSIGNED NULL,                     -- empleada asignada
  tratamiento_id  INT UNSIGNED NULL,
  inicio          DATETIME     NOT NULL,
  fin             DATETIME     NOT NULL,
  estado          ENUM('reservado','confirmado','atendido','ausente','cancelado') NOT NULL DEFAULT 'reservado',
  notas           VARCHAR(255) NULL,
  creado_por      INT UNSIGNED NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_turnos_salon       FOREIGN KEY (salon_id)       REFERENCES salones(id),
  CONSTRAINT fk_turnos_cliente     FOREIGN KEY (cliente_id)     REFERENCES clientes(id) ON DELETE SET NULL,
  CONSTRAINT fk_turnos_usuario     FOREIGN KEY (usuario_id)     REFERENCES usuarios(id),
  CONSTRAINT fk_turnos_tratamiento FOREIGN KEY (tratamiento_id) REFERENCES tratamientos(id),
  KEY ix_turnos_agenda (salon_id, inicio),
  KEY ix_turnos_usuario (usuario_id, inicio)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 6. Operación diaria (lo que cargan las empleadas)
-- ---------------------------------------------------------------------
-- Una atención = un servicio realizado. Guarda snapshots (precio, costo, comisión) para que
-- los reportes históricos no cambien cuando se modifican precios o costos.
CREATE TABLE atenciones (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  usuario_id      INT UNSIGNED NOT NULL,                 -- empleada que atendió
  tratamiento_id  INT UNSIGNED NOT NULL,
  cliente_id      INT UNSIGNED NULL,
  turno_id        INT UNSIGNED NULL,
  fecha           DATETIME     NOT NULL,
  precio_lista    DECIMAL(12,2) NOT NULL DEFAULT 0,      -- tratamientos.precio al momento
  descuento       DECIMAL(12,2) NOT NULL DEFAULT 0,
  precio_cobrado  DECIMAL(12,2) NOT NULL DEFAULT 0,
  medio_pago      ENUM('efectivo','transferencia','debito','credito','mercadopago','otro') NULL,
  costo_insumos   DECIMAL(12,2) NOT NULL DEFAULT 0,      -- suma de atencion_productos al momento
  comision_monto  DECIMAL(12,2) NOT NULL DEFAULT 0,
  estado          ENUM('registrada','anulada') NOT NULL DEFAULT 'registrada',
  notas           VARCHAR(255) NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  anulada_por     INT UNSIGNED NULL,
  anulada_en      DATETIME     NULL,
  CONSTRAINT fk_atenciones_salon       FOREIGN KEY (salon_id)       REFERENCES salones(id),
  CONSTRAINT fk_atenciones_usuario     FOREIGN KEY (usuario_id)     REFERENCES usuarios(id),
  CONSTRAINT fk_atenciones_tratamiento FOREIGN KEY (tratamiento_id) REFERENCES tratamientos(id),
  CONSTRAINT fk_atenciones_cliente     FOREIGN KEY (cliente_id)     REFERENCES clientes(id) ON DELETE SET NULL,
  CONSTRAINT fk_atenciones_turno       FOREIGN KEY (turno_id)       REFERENCES turnos(id)   ON DELETE SET NULL,
  KEY ix_atenciones_fecha (salon_id, fecha),
  KEY ix_atenciones_usuario (usuario_id, fecha)
) ENGINE=InnoDB;

-- Material REALMENTE usado en la atención. Se precarga con la receta del tratamiento
-- (incluyendo la de los individuales si es combo) y la empleada puede corregir cantidades o agregar.
CREATE TABLE atencion_productos (
  atencion_id     INT UNSIGNED NOT NULL,
  producto_id     INT UNSIGNED NOT NULL,
  cantidad        DECIMAL(10,3) NOT NULL,                -- en la `medida` del producto
  costo_unitario  DECIMAL(12,4) NOT NULL DEFAULT 0,      -- costo/contenido al momento
  PRIMARY KEY (atencion_id, producto_id),
  CONSTRAINT fk_ap_atencion FOREIGN KEY (atencion_id) REFERENCES atenciones(id) ON DELETE CASCADE,
  CONSTRAINT fk_ap_producto FOREIGN KEY (producto_id) REFERENCES productos(id)
) ENGINE=InnoDB;

-- Compras de insumos (reposición de stock)
CREATE TABLE compras (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  usuario_id      INT UNSIGNED NULL,
  fecha           DATE         NOT NULL,
  proveedor       VARCHAR(120) NULL,
  total           DECIMAL(12,2) NOT NULL DEFAULT 0,
  medio_pago      ENUM('efectivo','transferencia','debito','credito','mercadopago','otro') NULL,
  notas           VARCHAR(255) NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_compras_salon   FOREIGN KEY (salon_id)   REFERENCES salones(id),
  CONSTRAINT fk_compras_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  KEY ix_compras_fecha (salon_id, fecha)
) ENGINE=InnoDB;

CREATE TABLE compra_items (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  compra_id       INT UNSIGNED NOT NULL,
  producto_id     INT UNSIGNED NOT NULL,
  envases         DECIMAL(10,3) NOT NULL,                -- cantidad de envases comprados
  costo_envase    DECIMAL(12,2) NOT NULL,                -- actualiza productos.costo
  CONSTRAINT fk_ci_compra   FOREIGN KEY (compra_id)   REFERENCES compras(id) ON DELETE CASCADE,
  CONSTRAINT fk_ci_producto FOREIGN KEY (producto_id) REFERENCES productos(id)
) ENGINE=InnoDB;

ALTER TABLE gastos ADD CONSTRAINT fk_gastos_compra FOREIGN KEY (compra_id) REFERENCES compras(id) ON DELETE SET NULL;

-- Libro mayor de stock: TODO cambio de productos.stock genera una fila acá (misma transacción).
--   inicial  = carga inicial      compra = reposición (compra_items)
--   consumo  = atención o uso suelto (ej. "se terminó el alcohol")
--   merma    = vencido/roto/derramado      ajuste = recuento físico
CREATE TABLE movimientos_stock (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NOT NULL,
  producto_id     INT UNSIGNED NOT NULL,
  usuario_id      INT UNSIGNED NULL,
  tipo            ENUM('inicial','compra','consumo','merma','ajuste') NOT NULL,
  cantidad        DECIMAL(12,3) NOT NULL,                -- en `medida` del producto; negativo = sale
  envases         DECIMAL(12,4) NOT NULL,                -- delta en envases (= cantidad / contenido); negativo = sale
  stock_resultante DECIMAL(12,4) NOT NULL,               -- stock en envases después del movimiento
  costo_unitario  DECIMAL(12,4) NULL,
  atencion_id     INT UNSIGNED NULL,
  compra_id       INT UNSIGNED NULL,
  motivo          VARCHAR(200) NULL,
  fecha           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ms_salon    FOREIGN KEY (salon_id)    REFERENCES salones(id),
  CONSTRAINT fk_ms_producto FOREIGN KEY (producto_id) REFERENCES productos(id),
  CONSTRAINT fk_ms_usuario  FOREIGN KEY (usuario_id)  REFERENCES usuarios(id),
  CONSTRAINT fk_ms_atencion FOREIGN KEY (atencion_id) REFERENCES atenciones(id) ON DELETE SET NULL,
  CONSTRAINT fk_ms_compra   FOREIGN KEY (compra_id)   REFERENCES compras(id)    ON DELETE SET NULL,
  KEY ix_ms_producto (producto_id, fecha),
  KEY ix_ms_salon_fecha (salon_id, fecha)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 7. Auditoría (quién cambió qué: precios, costos, usuarios, anulaciones)
-- ---------------------------------------------------------------------
CREATE TABLE auditoria (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  salon_id        INT UNSIGNED NULL,
  usuario_id      INT UNSIGNED NULL,
  accion          VARCHAR(40)  NOT NULL,                 -- crear, editar, eliminar, anular, login...
  entidad         VARCHAR(40)  NOT NULL,                 -- producto, tratamiento, usuario...
  entidad_id      VARCHAR(40)  NULL,
  datos           LONGTEXT     NULL CHECK (datos IS NULL OR JSON_VALID(datos)),  -- antes/después
  ip              VARCHAR(45)  NULL,
  fecha           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_auditoria (salon_id, fecha),
  KEY ix_auditoria_entidad (entidad, entidad_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 8. Vistas de apoyo
-- ---------------------------------------------------------------------
-- Costo por unidad de medida (costo envase / rinde) y stock expresado en unidades
CREATE VIEW v_productos AS
SELECT p.*,
       c.nombre AS categoria,
       CASE WHEN p.contenido > 0 THEN p.costo / p.contenido ELSE 0 END AS costo_unidad,
       p.stock * p.contenido AS stock_unidades,
       (p.stock <= p.stock_minimo) AS bajo_minimo
FROM productos p
LEFT JOIN categorias c ON c.id = p.categoria_id;

-- Costo de insumos PROPIOS de cada tratamiento (los combos además suman sus incluidos: resolver en la API)
CREATE VIEW v_tratamiento_costo_propio AS
SELECT t.id AS tratamiento_id, t.salon_id,
       COALESCE(SUM(tp.cantidad * CASE WHEN p.contenido > 0 THEN p.costo / p.contenido ELSE 0 END), 0) + t.extra AS costo_insumos_propio
FROM tratamientos t
LEFT JOIN tratamiento_productos tp ON tp.tratamiento_id = t.id
LEFT JOIN productos p ON p.id = tp.producto_id
GROUP BY t.id, t.salon_id, t.extra;
