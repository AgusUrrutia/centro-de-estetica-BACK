// Cálculos de costos y precios. Port 1:1 de index.html: costoUnidad(), usoDe(), extraDe(),
// costoInsumos(), fijoPorAtencion(), calc() y consumoSemanal(). Si cambia la fórmula en un lado,
// cambiarla en el otro (o, una vez migrado el front, dejarla solo acá).
const { redondear } = require('../util');

class Catalogo {
  constructor({ salon, categorias, productos, tratamientos, fijos }) {
    this.salon = salon;
    this.categorias = categorias;
    this.productos = productos;
    this.tratamientos = tratamientos;
    this.fijos = fijos;
    this._p = new Map(productos.map((p) => [p.id, p]));
    this._t = new Map(tratamientos.map((t) => [t.id, t]));
  }

  prod(id) { return this._p.get(Number(id)); }
  trat(id) { return this._t.get(Number(id)); }

  costoUnidad(p) { return p && p.contenido > 0 ? p.costo / p.contenido : 0; }

  /** Productos (Map producto_id → cantidad) que usa UNA atención. Los combos suman los de sus individuales. */
  usoDe(t, seen = new Set()) {
    const m = new Map();
    if (!t || seen.has(t.id)) return m;
    seen.add(t.id);
    for (const it of t.items) {
      const p = this.prod(it.producto_id);
      if (p && p.activo) m.set(p.id, (m.get(p.id) || 0) + (Number(it.cantidad) || 0));
    }
    if (t.tipo === 'combo') {
      for (const id of t.incluye) {
        for (const [k, c] of this.usoDe(this.trat(id), seen)) m.set(k, (m.get(k) || 0) + c);
      }
    }
    return m;
  }

  extraDe(t, seen = new Set()) {
    if (!t || seen.has(t.id)) return 0;
    seen.add(t.id);
    return (Number(t.extra) || 0) + (t.tipo === 'combo' ? t.incluye.reduce((a, id) => a + this.extraDe(this.trat(id), seen), 0) : 0);
  }

  costoInsumos(t) {
    let total = 0;
    for (const [pid, c] of this.usoDe(t)) total += c * this.costoUnidad(this.prod(pid));
    return total + this.extraDe(t);
  }

  semanasMes() { return this.salon.dias_semana > 0 ? this.salon.dias_mes / this.salon.dias_semana : 4; }
  totalFijos() { return this.fijos.reduce((a, f) => a + (Number(f.monto) || 0), 0); }
  atencionesSemana() { return this.tratamientos.filter((t) => t.activo).reduce((a, t) => a + (Number(t.por_semana) || 0), 0); }
  atencionesMes() { return this.atencionesSemana() * this.semanasMes(); }
  fijoPorAtencion() { const n = this.atencionesMes(); return n > 0 ? this.totalFijos() / n : 0; }

  calc(t) {
    const insumos = this.costoInsumos(t);
    const fijo = this.fijoPorAtencion();
    const total = insumos + fijo;
    const m = Math.min(Number(this.salon.margen_objetivo) || 0, 95) / 100;
    const r = Number(this.salon.redondeo) || 1;
    const sugerido = Math.ceil(total / (1 - m) / r) * r;
    const precio = Number(t.precio) || 0;
    const ganancia = precio ? precio - total : null;
    const margen = precio ? (ganancia / precio) * 100 : null;
    return {
      insumos: redondear(insumos),
      fijo: redondear(fijo),
      total: redondear(total),
      sugerido,
      ganancia: ganancia == null ? null : redondear(ganancia),
      margen: margen == null ? null : redondear(margen, 1),
    };
  }

  /** Consumo semanal estimado por producto (Map producto_id → cantidad en su medida). */
  consumoSemanal() {
    const m = new Map();
    for (const t of this.tratamientos) {
      const n = Number(t.por_semana) || 0;
      if (!n || !t.activo) continue;
      for (const [pid, c] of this.usoDe(t)) m.set(pid, (m.get(pid) || 0) + c * n);
    }
    return m;
  }
}

/** Carga todo el catálogo del salón (incluye inactivos, para resolver historial). */
async function cargarCatalogo(q, salonId) {
  const [salon] = await q('SELECT * FROM salones WHERE id = ?', [salonId]);
  const categorias = await q('SELECT * FROM categorias WHERE salon_id = ? ORDER BY orden, nombre', [salonId]);
  const productos = await q(
    `SELECT p.*, c.nombre AS categoria FROM productos p LEFT JOIN categorias c ON c.id = p.categoria_id
     WHERE p.salon_id = ? ORDER BY c.orden, p.id`, [salonId]);
  const tratamientos = await q(
    `SELECT t.*, c.nombre AS categoria FROM tratamientos t LEFT JOIN categorias c ON c.id = t.categoria_id
     WHERE t.salon_id = ? ORDER BY c.orden, t.orden, t.id`, [salonId]);
  const items = await q(
    `SELECT tp.tratamiento_id, tp.producto_id, tp.cantidad FROM tratamiento_productos tp
     JOIN tratamientos t ON t.id = tp.tratamiento_id WHERE t.salon_id = ?`, [salonId]);
  const incluye = await q(
    `SELECT ct.combo_id, ct.tratamiento_id FROM combo_tratamientos ct
     JOIN tratamientos t ON t.id = ct.combo_id WHERE t.salon_id = ?`, [salonId]);
  const fijos = await q('SELECT * FROM gastos_fijos WHERE salon_id = ? AND activo = 1 ORDER BY orden, id', [salonId]);

  const porId = new Map(tratamientos.map((t) => [t.id, Object.assign(t, { items: [], incluye: [] })]));
  for (const it of items) porId.get(it.tratamiento_id)?.items.push({ producto_id: it.producto_id, cantidad: it.cantidad });
  for (const ct of incluye) porId.get(ct.combo_id)?.incluye.push(ct.tratamiento_id);

  return new Catalogo({ salon, categorias, productos, tratamientos, fijos });
}

module.exports = { Catalogo, cargarCatalogo };
