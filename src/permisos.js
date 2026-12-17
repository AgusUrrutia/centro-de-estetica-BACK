// =====================================================================
// PERMISOS POR ROL — PROVISORIO (la matriz todavía no está definida)
// Es el ÚNICO lugar donde se decide qué rol puede qué. Para cambiar un permiso
// alcanza con editar este mapa: las rutas solo piden `requiere('permiso')`.
// `superadmin` tiene todos los permisos siempre.
// El front recibe la lista de permisos del usuario en /auth/login y /auth/me
// para mostrar u ocultar pantallas.
// =====================================================================

const TODOS = ['dueno', 'encargado', 'empleado'];
const GESTION = ['dueno', 'encargado'];

const PERMISOS = {
  'salon.editar': ['dueno'],               // datos del salón, marca, parámetros de cálculo
  'usuarios.gestionar': ['dueno'],         // ABM de usuarios del salón

  'catalogo.ver': TODOS,                   // categorías, productos, tratamientos (sin costos)
  'catalogo.editar': GESTION,              // alta/edición de productos, tratamientos, recetas, precios
  'costos.ver': GESTION,                   // costos, márgenes, sugeridos; si no lo tiene, la API los quita de las respuestas

  'gastos.gestionar': GESTION,             // gastos fijos y gastos reales
  'compras.gestionar': GESTION,            // compras de insumos (suman stock)

  'stock.ver': TODOS,
  'stock.consumir': TODOS,                 // consumo suelto y merma
  'stock.ajustar': GESTION,                // ajuste por recuento físico

  'atenciones.registrar': TODOS,           // registrar servicio + material usado
  'atenciones.ver_todas': GESTION,         // sin esto, solo ve y registra las propias
  'atenciones.anular': GESTION,

  'clientes.gestionar': TODOS,
  'turnos.gestionar': TODOS,               // agenda: ver/cargar/mover turnos
  'agenda.configurar': GESTION,            // agenda + Google: reenviar turnos a Google, mail de prueba
  'reportes.ver': GESTION,
};

function puede(usuario, permiso) {
  if (!usuario) return false;
  if (usuario.rol === 'superadmin') return true;
  return (PERMISOS[permiso] || []).includes(usuario.rol);
}

function permisosDe(usuario) {
  return Object.keys(PERMISOS).filter((p) => puede(usuario, p));
}

module.exports = { PERMISOS, puede, permisosDe };
