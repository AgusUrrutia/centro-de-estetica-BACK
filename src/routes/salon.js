// Salón actual (el del token): datos, marca blanca y parámetros de cálculo (S.config del index.html).
const { Router } = require('express');
const { query, tx } = require('../db');
const { validar, z, v, limpio } = require('../util');
const { requiere } = require('../auth');
const { auditar } = require('../services/auditoria');

const esquemaSalon = z.object({
  nombre: v.txt(120).optional(),
  razon_social: v.txtOpc(150),
  cuit: v.txtOpc(20),
  telefono: v.txtOpc(40),
  email: v.txtOpc(120),
  direccion: v.txtOpc(200),
  logo_url: v.txtOpc(255),
  color_primario: v.color.optional(),
  color_suave: v.color.optional(),
  margen_objetivo: z.coerce.number().min(0).max(95).optional(),
  dias_mes: z.coerce.number().int().min(1).max(31).optional(),
  dias_semana: z.coerce.number().int().min(1).max(7).optional(),
  redondeo: z.coerce.number().int().min(1).max(1000000).optional(),
  moneda: z.string().length(3).optional(),
  zona_horaria: z.string().max(40).optional(),
});

const r = Router();

r.get('/', async (req, res) => {
  const [s] = await query('SELECT * FROM salones WHERE id = ?', [req.salonId]);
  res.json(s);
});

r.put('/', requiere('salon.editar'), async (req, res) => {
  const d = limpio(validar(esquemaSalon, req.body));
  if (Object.keys(d).length) {
    await tx(async (q) => {
      await q('UPDATE salones SET ? WHERE id = ?', [d, req.salonId]);
      await auditar(q, req, 'editar', 'salon', req.salonId, d);
    });
  }
  const [s] = await query('SELECT * FROM salones WHERE id = ?', [req.salonId]);
  res.json(s);
});

module.exports = r;
module.exports.esquemaSalon = esquemaSalon;
