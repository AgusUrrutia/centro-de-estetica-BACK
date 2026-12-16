// Cálculos de costos y precios. Port 1:1 de index.html: costoUnidad(), usoDe(), extraDe(),
// costoInsumos(), fijoPorAtencion(), calc() y consumoSemanal(). Si cambia la fórmula en un lado,
// cambiarla en el otro (o, una vez migrado el front, dejarla solo acá).
const { redondear } = require('../util');
const { col, ses, doc, ES } = require('../db');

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

/** Carga todo el catálogo del salón (incluye inactivos, para resolver historial). Documentos con `id`. */
async function cargarCatalogo(s, salonId) {
  const o = ses(s);
  const [salonDoc, cats, prods, trats, fijosDocs] = await Promise.all([
    col('salones').findOne({ _id: salonId }, o),
    col('categorias').find({ salon_id: salonId }, { ...o, collation: ES }).sort({ orden: 1, nombre: 1 }).toArray(),
    col('productos').find({ salon_id: salonId }, o).toArray(),
    col('tratamientos').find({ salon_id: salonId }, o).toArray(),
    col('gastos_fijos').find({ salon_id: salonId, activo: 1 }, o).sort({ orden: 1, _id: 1 }).toArray(),
  ]);
  const categorias = cats.map(doc);
  const cat = new Map(categorias.map((c) => [c.id, c]));
  // Orden como el viejo "ORDER BY c.orden, ..." (sin categoría primero)
  const ordenCat = (x) => (x.categoria_id != null && cat.has(x.categoria_id) ? cat.get(x.categoria_id).orden : -Infinity);
  const conCategoria = (x) => ({ ...doc(x), categoria: cat.get(x.categoria_id)?.nombre ?? null });

  const productos = prods.map(conCategoria).sort((a, b) => ordenCat(a) - ordenCat(b) || a.id - b.id);
  const tratamientos = trats
    .map((t) => ({ ...conCategoria(t), items: (t.items || []).map((i) => ({ ...i })), incluye: [...(t.incluye || [])] }))
    .sort((a, b) => ordenCat(a) - ordenCat(b) || a.orden - b.orden || a.id - b.id);

  return new Catalogo({ salon: doc(salonDoc), categorias, productos, tratamientos, fijos: fijosDocs.map(doc) });
}

module.exports = { Catalogo, cargarCatalogo };
