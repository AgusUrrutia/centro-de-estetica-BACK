// Generador de ABM para colecciones simples del salón (gastos fijos, gastos, clientes, turnos).
// Toda consulta va filtrada por salon_id del token.
const { Router } = require('express');
const { col, tx, ses, doc, insertar, porId, ES } = require('../db');
const { validar, limpio, paginado } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');

/**
 * @param o.coleccion    nombre de la colección
 * @param o.entidad      nombre para auditoría/mensajes
 * @param o.permiso      permiso requerido (o { ver, editar })
 * @param o.esquema      zod object para alta (la edición usa .partial())
 * @param o.orden        sort de Mongo, ej. { fecha: -1, _id: -1 }
 * @param o.filtros      (req, f) → agrega condiciones al filtro desde req.query
 * @param o.bajaLogica   true → DELETE pone activo = 0
 * @param o.antesDeGuardar async (s, req, datos, id?) → validaciones extra (referencias del salón, etc.)
 * @param o.alCrear      (req, datos) → completa campos automáticos (ej. usuario_id)
 */
function crud(o) {
  const r = Router();
  const permVer = typeof o.permiso === 'string' ? o.permiso : o.permiso.ver;
  const permEditar = typeof o.permiso === 'string' ? o.permiso : o.permiso.editar;
  const que = o.entidad[0].toUpperCase() + o.entidad.slice(1);

  r.get('/', requiere(permVer), async (req, res) => {
    const f = { salon_id: req.salonId };
    if (o.bajaLogica && req.query.activos !== '0') f.activo = 1;
    o.filtros?.(req, f);
    const { limit, offset } = paginado(req.query);
    const lista = await col(o.coleccion).find(f, { collation: ES }).sort(o.orden).skip(offset).limit(limit).toArray();
    res.json(lista.map(doc));
  });

  r.get('/:id', requiere(permVer), async (req, res) => {
    res.json(await porId(o.coleccion, req.params.id, req.salonId, que));
  });

  r.post('/', requiere(permEditar), async (req, res) => {
    const d = limpio(validar(o.esquema, req.body));
    const id = await tx(async (s) => {
      await o.antesDeGuardar?.(s, req, d);
      const nuevo = await insertar(o.coleccion, { ...d, ...(o.alCrear?.(req, d) || {}), salon_id: req.salonId }, s);
      if (o.auditar) await auditar(s, req, 'crear', o.entidad, nuevo, d);
      return nuevo;
    });
    res.status(201).json(await porId(o.coleccion, id, req.salonId));
  });

  r.put('/:id', requiere(permEditar), async (req, res) => {
    const id = Number(req.params.id);
    const d = limpio(validar(o.esquema.partial(), req.body));
    await tx(async (s) => {
      const antes = await porId(o.coleccion, id, req.salonId, que, s);
      await o.antesDeGuardar?.(s, req, d, id);
      if (Object.keys(d).length) await col(o.coleccion).updateOne({ _id: id }, { $set: d }, ses(s));
      if (o.auditar) await auditar(s, req, 'editar', o.entidad, id, { antes, cambios: d });
    });
    res.json(await porId(o.coleccion, id, req.salonId));
  });

  r.delete('/:id', requiere(permEditar), async (req, res) => {
    const id = Number(req.params.id);
    await tx(async (s) => {
      await porId(o.coleccion, id, req.salonId, que, s);
      if (o.bajaLogica) await col(o.coleccion).updateOne({ _id: id }, { $set: { activo: 0 } }, ses(s));
      else await col(o.coleccion).deleteOne({ _id: id }, ses(s));
      if (o.auditar) await auditar(s, req, 'eliminar', o.entidad, id);
    });
    res.json({ ok: true });
  });

  return r;
}

module.exports = { crud };
