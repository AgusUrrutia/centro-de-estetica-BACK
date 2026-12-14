// Generador de ABM para tablas simples del salón (gastos fijos, gastos, clientes, turnos).
// Toda consulta va filtrada por salon_id del token.
const { Router } = require('express');
const { query, tx } = require('../db');
const { validar, limpio, porId, paginado } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');

/**
 * @param o.tabla        nombre de la tabla
 * @param o.entidad      nombre para auditoría/mensajes
 * @param o.permiso      permiso requerido (o { ver, editar })
 * @param o.esquema      zod object para alta (la edición usa .partial())
 * @param o.orden        ORDER BY
 * @param o.filtros      (req, w, p) → agrega condiciones WHERE desde req.query
 * @param o.bajaLogica   true → DELETE pone activo = 0
 * @param o.antesDeGuardar async (q, req, datos, id?) → validaciones extra (FKs del salón, etc.)
 * @param o.alCrear      (req, datos) → completa columnas automáticas (ej. usuario_id)
 */
function crud(o) {
  const r = Router();
  const permVer = typeof o.permiso === 'string' ? o.permiso : o.permiso.ver;
  const permEditar = typeof o.permiso === 'string' ? o.permiso : o.permiso.editar;
  const que = o.entidad[0].toUpperCase() + o.entidad.slice(1);

  r.get('/', requiere(permVer), async (req, res) => {
    const w = ['salon_id = ?'], p = [req.salonId];
    if (o.bajaLogica && req.query.activos !== '0') w.push('activo = 1');
    o.filtros?.(req, w, p);
    const { limit, offset } = paginado(req.query);
    res.json(await query(`SELECT * FROM ${o.tabla} WHERE ${w.join(' AND ')} ORDER BY ${o.orden} LIMIT ? OFFSET ?`, [...p, limit, offset]));
  });

  r.get('/:id', requiere(permVer), async (req, res) => {
    res.json(await porId(query, o.tabla, Number(req.params.id), req.salonId, que));
  });

  r.post('/', requiere(permEditar), async (req, res) => {
    const d = limpio(validar(o.esquema, req.body));
    const id = await tx(async (q) => {
      await o.antesDeGuardar?.(q, req, d);
      const { insertId } = await q(`INSERT INTO ${o.tabla} SET ?`, [{ ...d, ...(o.alCrear?.(req, d) || {}), salon_id: req.salonId }]);
      if (o.auditar) await auditar(q, req, 'crear', o.entidad, insertId, d);
      return insertId;
    });
    res.status(201).json(await porId(query, o.tabla, id, req.salonId));
  });

  r.put('/:id', requiere(permEditar), async (req, res) => {
    const id = Number(req.params.id);
    const d = limpio(validar(o.esquema.partial(), req.body));
    await tx(async (q) => {
      const antes = await porId(q, o.tabla, id, req.salonId, que);
      await o.antesDeGuardar?.(q, req, d, id);
      if (Object.keys(d).length) await q(`UPDATE ${o.tabla} SET ? WHERE id = ?`, [d, id]);
      if (o.auditar) await auditar(q, req, 'editar', o.entidad, id, { antes, cambios: d });
    });
    res.json(await porId(query, o.tabla, id, req.salonId));
  });

  r.delete('/:id', requiere(permEditar), async (req, res) => {
    const id = Number(req.params.id);
    await tx(async (q) => {
      await porId(q, o.tabla, id, req.salonId, que);
      if (o.bajaLogica) await q(`UPDATE ${o.tabla} SET activo = 0 WHERE id = ?`, [id]);
      else await q(`DELETE FROM ${o.tabla} WHERE id = ?`, [id]);
      if (o.auditar) await auditar(q, req, 'eliminar', o.entidad, id);
    });
    res.json({ ok: true });
  });

  return r;
}

module.exports = { crud };
