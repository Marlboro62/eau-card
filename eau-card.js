/**
 * eau-card — « Carte Eau »
 *
 * Consommation d'eau lue en direct par un capteur branché sur le compteur d'eau (Aquaro, compteur d'impulsions
 * ESPHome…), d'après les statistiques de Home Assistant. Même présentation que la carte Gazpar
 * (Marlboro62/gazpar-card) et la carte ZLinky.
 *
 * type: custom:eau-card
 * entity: sensor.<compteur d'eau cumulé, en L ou en m³>
 * meter: auto                       (ou l, m3, pulses : compteur sans unité, avec pulse_volume en litres)
 * flow_entity: sensor.<débit>       (facultatif, L/min : pastille « Eau en cours »)
 * leak_entity: sensor.<fuite>       (facultatif : alerte de fuite)
 * price: 2.20                       (€ par m³ d'eau potable, ou price_entity: input_number.…)
 * sanitation_price: 1.90            (€ par m³ d'assainissement, ou sanitation_price_entity)
 * currency: CHF                     (symbole de la monnaie, € par défaut)
 * subscription_price: 5.50          (abonnement en € par mois)
 *
 * © 2026 Marlboro62.
 */
(() => {
const CARD_VERSION = "0.4.0";

/* ------------------------------------------------------------- affichage */

const fmt = (n, digits = 1) =>
  n === null || n === undefined
    ? "—"
    : Number(n).toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Symbole de la monnaie choisi dans la carte (texte libre, 5 caractères au plus) ; € par défaut. */
const currencyOf = (c) => Array.from(String(c?.currency ?? "").trim()).slice(0, 5).join("").trim() || "€";

/** Échelle d'un graphique en barres : pas « rond » (1, 2, 2,5 ou 5 × 10ⁿ) donnant 3 ou 4 graduations,
 *  haut de l'échelle arrondi au pas. Sans échelle (show_scale: false), le haut reste juste au-dessus
 *  de la plus haute barre, comme avant. */
const chartScale = (dataMax, on, floor = 1) => {
  const m = Math.max(floor, dataMax || 0);
  if (!on) return { top: m * 1.08, ticks: [], gutter: "", grid: "" };
  const raw = m / 3.5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw);
  const top = Math.ceil(m / step - 1e-9) * step;
  const ticks = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9) + (String(step / mag).includes(".") ? 1 : 0));
  return {
    top,
    ticks,
    // lignes horizontales dans le SVG (trait fin quel que soit l'étirement), étiquettes en HTML (texte non déformé)
    grid: ticks.slice(1).map((v) => `<line class="grid" x1="0" x2="100" y1="${100 - (v / top) * 100}" y2="${100 - (v / top) * 100}" vector-effect="non-scaling-stroke"/>`).join(""),
    gutter: `<div class="axis" aria-hidden="true">${ticks.map((v) => `<span style="top:${100 - (v / top) * 100}%">${fmt(v, digits)}</span>`).join("")}</div>`,
  };
};

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Couleur choisie (hc_color, hp_color) : "#1e88e5", [r, g, b], rgb()/hsl(), var(--x) ou nom CSS.
 *  null si absente ou invalide (la couleur par défaut s'applique). */
const cssColor = (value) => {
  if (Array.isArray(value)) {
    const n = value.map(Number);
    return n.length === 3 && n.every(Number.isFinite) ? `rgb(${n.map((v) => Math.max(0, Math.min(255, Math.round(v)))).join(", ")})` : null;
  }
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
  if (/^(rgba?|hsla?)\([\d\s.,%/]+\)$/i.test(v) || /^var\(--[\w-]+\)$/.test(v) || /^[a-z]{3,20}$/i.test(v)) return v;
  return null;
};

/** Prix du kWh saisis dans la carte (hc_price + hp_price, ou base_price), en €/kWh ; null si non renseignés. */
const positivePrice = (v) => {
  const x = Number(typeof v === "string" ? v.replace(",", ".") : v);
  return Number.isFinite(x) && x > 0 ? x : null;
};

/** Conversions pour la roue de couleurs de l'éditeur (teinte 0-360, saturation et luminosité 0-1). */
const hsvToHex = (h, sat, val) => {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (val - val * sat * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return "#" + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, "0")).join("");
};
const hexToHsv = (hex) => {
  let m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m && /^#?([0-9a-f]{3})$/i.test(hex || "")) m = [0, hex.replace("#", "").split("").map((x) => x + x).join("")];
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
};
/** "#1e88e5", [r, g, b] ou "rgb(...)" -> "#rrggbb" (pour la roue), sinon null */
const toHex = (value) => {
  const col = cssColor(value);
  if (!col) return null;
  if (/^#[0-9a-f]{6}$/i.test(col)) return col.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(col)) return ("#" + col.slice(1).split("").map((x) => x + x).join("")).toLowerCase();
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(col);
  return m ? "#" + m.slice(1, 4).map((x) => Math.min(255, Number(x)).toString(16).padStart(2, "0")).join("") : null;
};

/** Classe de thème de la carte :
 *  v2   : style MyElectricalData, toujours bleu nuit ;
 *  auto : style MyElectricalData, bleu nuit si Home Assistant est en mode sombre, clair sinon ;
 *  ha   : couleurs du thème Home Assistant (clair ou sombre). */
const themeClass = (theme, hass) => {
  const light = hass?.themes?.darkMode === false;
  if (theme === "ha") return `th-ha${light ? " light" : ""}`;
  if (theme === "auto") return `th-v2${light ? " light" : ""}`;
  return "th-v2";
};

/* ------------------------------------------------------------------ style */

const STYLE_BASE = `<style>
:host {
  --med-bg: #1a2434; --med-surface: #212d40; --med-line: #2f3d55;
  --med-text: #e7edf5; --med-muted: #8fa0b8;
  --med-green: #96d21f; --med-blue: #1d93e3;
  --med-hc: #4a7bd8; --med-hp: #d27333;
  --t-blue: #3f7ff0; --t-white: #e9eef4; --t-red: #ee4a4a;
  --med-up: #f08a4b; --med-down: #5fcf8a;
}
ha-card { background: var(--med-bg); color: var(--med-text); border: 1px solid var(--med-line);
  border-radius: 18px; overflow: hidden; font-variant-numeric: tabular-nums; container-type: inline-size; }
header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 18px 8px; flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 10px; }
.brand svg { width: 34px; height: 34px; fill: none; }
.brand .house { stroke: var(--med-green); stroke-width: 2.4; stroke-linejoin: round; stroke-linecap: round; }
.brand .bolt { fill: var(--med-accent, var(--med-blue)); }
.title { font-size: 1.15rem; font-weight: 700; letter-spacing: .2px; }
.sub { font-size: .78rem; color: var(--med-muted); }
.tempo { display: flex; gap: 8px; }
.pill { display: flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px;
  background: var(--med-surface); border: 1px solid var(--med-line); font-size: .78rem; }
.pill-l { color: var(--med-muted); }
.pill-v { font-weight: 600; }
.dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; background: var(--med-muted); flex: none; }
.t-blue .dot { background: var(--t-blue); } .t-white .dot { background: var(--t-white); } .t-red .dot { background: var(--t-red); }
.t-none .pill-v { color: var(--med-muted); font-weight: 400; }
.quotas { display: flex; align-items: center; gap: 14px; padding: 0 18px 10px; font-size: .82rem; }
.quota { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
.quota small { color: var(--med-muted); font-weight: 400; }
.quota-l { color: var(--med-muted); }

.hero { margin: 4px 12px 0; padding: 16px; border-radius: 14px; background: var(--med-surface);
  border: 1px solid var(--med-line); display: grid; grid-template-columns: 1fr auto; gap: 6px 16px; }
.hero-l { color: var(--med-muted); font-size: .85rem; }
.hero-v { font-size: 2.4rem; font-weight: 700; line-height: 1.1; }
.hero-v span, .tile-v span { font-size: .9rem; font-weight: 500; color: var(--med-muted); margin-left: 4px; }
.hero-r { text-align: right; align-self: center; }
.cost { font-size: 1.6rem; font-weight: 700; color: var(--med-green); }
.cost.none { color: var(--med-muted); }
.cost.est { color: var(--med-text); opacity: .85; }
.hero-p { font-size: .75rem; color: var(--med-muted); margin-top: 6px; }
.cost-l { font-size: .75rem; color: var(--med-muted); max-width: 160px; }
.evo { font-size: .8rem; font-weight: 600; margin-top: 2px; }
.evo.up { color: var(--med-up); } .evo.down { color: var(--med-down); }
.split { grid-column: 1 / -1; margin-top: 6px; }
.split.wait { font-size: .8rem; color: var(--med-muted); border-top: 1px dashed var(--med-line); padding-top: 8px; }
.bar { display: flex; height: 8px; border-radius: 6px; overflow: hidden; background: var(--med-line); }
.bar i { display: block; } .bar .hc { background: var(--med-hc); } .bar .hp { background: var(--med-hp); }
.split-l { display: flex; justify-content: space-between; font-size: .78rem; margin-top: 6px; }
.k-hc { color: var(--med-hc-text, #8fb0f0); } .k-hp { color: var(--med-hp-text, #eaa070); }

.tiles { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin: 10px 12px 0; }
@container (min-width: 620px) { .tiles { grid-template-columns: repeat(4, 1fr); } }
@container (min-width: 620px) { .tiles.six { grid-template-columns: repeat(3, 1fr); } }
.tile { padding: 12px; border-radius: 12px; border: 1px solid var(--med-line); }
.tile-l { font-size: .78rem; color: var(--med-muted); }
.tile-v { font-size: 1.35rem; font-weight: 700; margin-top: 2px; }
.tile-n { font-size: .72rem; color: var(--med-muted); margin-top: 4px; }

.chart { margin: 14px 12px 0; }
.chart-h { display: flex; justify-content: space-between; font-size: .82rem; color: var(--med-muted); margin: 0 4px 6px; }
.legend { display: flex; align-items: center; gap: 6px; }
.legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; margin-left: 6px; }
.legend .k-hc { background: var(--med-hc); } .legend .k-hp { background: var(--med-hp); }
.chart-h { flex-wrap: wrap; row-gap: 4px; }
/* durée de l'historique choisie sur la carte (7, 14 ou 31 jours) */
.zl-range-w { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.zl-range { display: inline-flex; border: 1px solid var(--med-line); border-radius: 999px; overflow: hidden; }
.zl-range button { all: unset; cursor: pointer; padding: 2px 9px; font-size: calc(.74rem * var(--fs, 1)); color: var(--med-muted); line-height: 1.5; }
.zl-range button + button { border-left: 1px solid var(--med-line); }
.zl-range button.on { background: var(--med-blue); color: #fff; font-weight: 600; }
.zl-range button:hover:not(.on) { color: var(--med-text); }
.zl-range button:focus-visible { outline: 2px solid var(--med-blue); outline-offset: -2px; }
.zl-range-n { font-style: normal; font-size: calc(.7rem * var(--fs, 1)); }
.chart-h > span:first-child, .legend .legend-t { white-space: nowrap; }
.legend .legend-t { margin-right: 2px; }
.legend i.pair { margin-left: 2px; }
.chart svg { width: 100%; height: 130px; display: block; }
.chart rect.hc { fill: var(--med-hc); } .chart rect.hp { fill: var(--med-hp); }
.chart rect.partial { fill: var(--med-muted); opacity: .35; }
.chart rect.base { fill: var(--med-base, var(--med-hc)); }
.legend .k-base { background: var(--med-base, var(--med-hc)); }
.chart g.est { opacity: .45; }
.chart rect.sel { fill: rgba(255,255,255,.06); }
.chart rect.hit { fill: transparent; cursor: pointer; }
.days { display: grid; margin-top: 4px; }
/* échelle des graphiques : colonne des valeurs à gauche, lignes horizontales discrètes */
.plot { position: relative; }
.chart.scaled { --axis: 32px; }
.chart.scaled .plot, .chart.scaled .days, .chart.scaled .zl-hl { margin-left: var(--axis); }
.axis { position: absolute; top: 0; bottom: 0; left: calc(-1 * var(--axis)); width: calc(var(--axis) - 5px); pointer-events: none; }
.axis span { position: absolute; right: 0; transform: translateY(-50%); font-size: calc(.62rem * var(--fs, 1)); line-height: 1;
  color: var(--med-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.axis span:first-child { transform: translateY(-100%); }
.chart line.grid { stroke: var(--med-line); stroke-width: 1; stroke-dasharray: 3 3; }
.day { all: unset; cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 1px;
  padding: 4px 0; border-radius: 8px; font-size: .68rem; color: var(--med-muted); text-transform: capitalize; }
.day b { color: var(--med-text); font-size: .78rem; }
.day .dot { width: 6px; height: 6px; margin-top: 2px; }
.day.on { background: var(--med-surface); }
.day:focus-visible { outline: 2px solid var(--med-accent, var(--med-blue)); }

.detail { margin: 8px 12px 0; padding: 10px 12px; border-radius: 12px; background: var(--med-surface); border: 1px solid var(--med-line); }
.detail-h { display: flex; align-items: center; gap: 8px; font-size: .8rem; color: var(--med-muted); }
.tag { padding: 1px 8px; border-radius: 999px; font-size: .72rem; font-weight: 700; color: #0f1724; }
.tag.t-blue { background: var(--t-blue); color: #fff; } .tag.t-white { background: var(--t-white); } .tag.t-red { background: var(--t-red); color: #fff; }
.detail-v { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 4px; font-size: .9rem; }
.sep { width: 1px; height: 12px; background: var(--med-line); }
.detail-p { font-size: .78rem; color: var(--med-muted); margin-top: 4px; }
.warn { color: var(--t-red); font-style: normal; font-weight: 600; }

.power { margin: 10px 12px 0; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--med-line); }
.power.is-over { border-color: var(--t-red); }
.power-t { display: flex; justify-content: space-between; font-size: .85rem; }
.gauge { height: 6px; border-radius: 6px; background: var(--med-line); margin: 8px 0 6px; overflow: hidden; }
.gauge i { display: block; height: 100%; background: linear-gradient(90deg, var(--med-green), var(--med-accent, var(--med-blue))); }
.is-over .gauge i { background: var(--t-red); }
.power-n { font-size: .75rem; color: var(--med-muted); }

.eco { margin: 10px 12px 0; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--med-line); font-size: .82rem; display: flex; align-items: center; gap: 8px; }
.eco.e-ok .dot { background: var(--med-down); }
.eco.e-warn { border-color: #f0a33a; } .eco.e-warn .dot { background: #f0a33a; }
.eco.e-alert { border-color: var(--t-red); } .eco.e-alert .dot { background: var(--t-red); }
.eco-l { color: var(--med-muted); }
footer { padding: 10px 18px 14px; font-size: .7rem; color: var(--med-muted); }
.empty { padding: 18px; display: flex; flex-direction: column; gap: 6px; font-size: .9rem; }
.empty span { color: var(--med-muted); }
/* Thème Home Assistant : fond, textes et bordures suivent le thème clair ou sombre */
ha-card.th-ha {
  /* accent (icônes, onglets, sélections, contours) : couleur principale du thème ; les bleus porteurs de sens restent bleus */
  --med-accent: var(--primary-color, #1d93e3);
  --med-on-accent: var(--text-primary-color, #fff);
  --med-bg: var(--ha-card-background, var(--card-background-color, #fff));
  --med-surface: color-mix(in srgb, var(--primary-text-color, #000) 5%, transparent);
  --med-line: var(--divider-color, rgba(127, 127, 127, .25));
  --med-text: var(--primary-text-color, #1f2937);
  --med-muted: var(--secondary-text-color, #6b7280);
  border-radius: var(--ha-card-border-radius, 12px);
  border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
}
ha-card.th-ha.light { --med-green: #4c8a0b; --med-up: #c2560f; --med-down: #1d8a4b; }
/* Style MyElectricalData en version claire (theme: auto quand Home Assistant est en mode clair) */
ha-card.th-v2.light {
  --med-bg: #ffffff; --med-surface: #f2f5f9; --med-line: #dbe2ec;
  --med-text: #1a2434; --med-muted: #5b6b82;
  --med-green: #4c8a0b; --med-blue: #1673b8; --med-up: #c2560f; --med-down: #1d8a4b;
  box-shadow: 0 1px 3px rgba(26, 36, 52, .08);
}
ha-card.light .k-hc { color: var(--med-hc-text, #2f5fb8); }
ha-card.light .k-hp { color: var(--med-hp-text, #b35619); }
ha-card.light .t-white .dot, ha-card.light .tag.t-white { box-shadow: inset 0 0 0 1px #aab3c0; }
ha-card.light .chart rect.sel { fill: rgba(0, 0, 0, .05); }
ha-card.light .tag.t-white { color: #1f2937; }
@media (max-width: 420px) { .hero-v { font-size: 2rem; } .tempo { width: 100%; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
.tiles.h3 { grid-template-columns: repeat(3, 1fr); grid-template-rows: repeat(2, auto); grid-auto-flow: column; }
.tiles.h3 .tile { padding: 8px 10px; min-width: 0; }
@container (max-width: 420px) { .tiles.h3 .tile-v { font-size: 1.1rem; } .tiles.h3 .tile-n { font-size: .66rem; } }
</style>`;
// Variable --fs (réglage « taille de la police ») : sans réglage elle vaut 1 et rien ne change.
const STYLE = STYLE_BASE.replace(/(-?\d*\.?\d+)rem/g, "calc($1rem * var(--fs, 1))");

const WHEEL_STYLE = `<style>
.med-colors { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-top: 16px; }
.med-colors[hidden] { display: none; }
.med-color { border: 1px solid var(--divider-color, #e0e0e0); border-radius: 12px; padding: 12px; min-width: 0; }
.med-color-t { font-weight: 500; margin-bottom: 10px; display: flex; align-items: center; gap: 8px; }
.med-color-t i { width: 18px; height: 18px; border-radius: 50%; border: 1px solid var(--divider-color, #ccc); flex: none; }
.med-wheel { position: relative; width: 180px; max-width: 100%; aspect-ratio: 1; margin: 0 auto; border-radius: 50%;
  touch-action: none; cursor: crosshair;
  background: radial-gradient(circle closest-side, #fff, rgba(255, 255, 255, 0)),
    conic-gradient(from 90deg, red, yellow, lime, cyan, blue, magenta, red); }
.med-wheel .shade { position: absolute; inset: 0; border-radius: 50%; background: #000; pointer-events: none; }
.med-wheel .dot { position: absolute; width: 18px; height: 18px; margin: -11px 0 0 -11px; border-radius: 50%;
  border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0, 0, 0, .5), 0 1px 4px rgba(0, 0, 0, .4); pointer-events: none; }
.med-color label { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: .9rem; }
.med-color input[type=range] { flex: 1; min-width: 0; width: 100%; accent-color: var(--primary-color, #03a9f4); }
.med-color-r { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.med-color-r input[type=text] { flex: 1; min-width: 0; font: inherit; padding: 6px 8px; border-radius: 6px;
  border: 1px solid var(--divider-color, #ccc); background: var(--card-background-color, #fff); color: var(--primary-text-color, #000); }
.med-color-r button { font: inherit; font-size: .85rem; padding: 6px 10px; border-radius: 6px; cursor: pointer;
  border: 1px solid var(--divider-color, #ccc); background: transparent; color: var(--primary-color, #03a9f4); }
.med-color small { display: block; margin-top: 6px; color: var(--secondary-text-color, #666); }
.med-tempo-t { display: flex; align-items: center; gap: 8px; margin-top: 16px; font-weight: 500; cursor: pointer; }
.med-small { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-top: 10px; }
.med-small .med-color { padding: 10px; }
.med-small .med-wheel { width: 120px; }
/* Colonnes étroites : luminosité sous son libellé, code et bouton l'un sous l'autre */
.med-small .med-color label { flex-direction: column; align-items: stretch; gap: 4px; font-size: .8rem; }
.med-small .med-color-r { flex-wrap: wrap; }
.med-small .med-color-r input[type=text], .med-small .med-color-r button { flex: 1 1 100%; }
.med-small .med-color-r button { padding: 6px 8px; }
</style>`;

function makeEditor(schema, labels, defaults, colors = [], schemaFor = () => schema) {
  const hasDays = schema.some(function has(s) { return s.name === "days" || (s.schema || []).some(has); });
  return class extends HTMLElement {
    setConfig(config) {
      this._config = { ...config };
      this._draw();
    }

    set hass(hass) {
      this._hass = hass;
      if (this._form) this._form.hass = hass;
      else this._draw();
    }

    _draw() {
      if (!this._hass || !this._config) return;
      if (!this._form) {
        this._form = document.createElement("ha-form");
        this._form.computeLabel = (s) => labels[s.name] || s.name;
        this._form.addEventListener("value-changed", (ev) => {
          const v = { ...ev.detail.value };
          if (hasDays && v.days !== undefined) v.days = Number(v.days);
          // Les couleurs se règlent avec les roues, hors du formulaire : garder la valeur en cours
          for (const c of colors) {
            if (this._config[c.key] !== undefined) v[c.key] = this._config[c.key];
            else delete v[c.key];
          }
          this._config = v;
          this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: v }, bubbles: true, composed: true }));
        });
        this.appendChild(this._form);
      }
      this._form.hass = this._hass;
      this._form.schema = schemaFor(this._config);
      this._form.data = hasDays
        ? { ...defaults, ...this._config, days: String(this._config.days || defaults.days) }
        : { ...defaults, ...this._config };
      if (colors.length) this._drawColors();
    }

    _emit() {
      this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config }, bubbles: true, composed: true }));
    }

    /** Enregistre une couleur (null : retour à la couleur par défaut, l'option disparaît du YAML). */
    _setColor(key, hex) {
      const v = { ...this._config };
      if (hex) v[key] = hex;
      else delete v[key];
      this._config = v;
      // Les roues Tempo non réglées suivent les couleurs HC / HP générales : tout repeindre
      for (const c of colors) this._paintColor(c.key);
      this._emit();
    }

    /** Couleur affichée quand l'option n'est pas réglée : la sienne par défaut, ou celle de l'option de repli. */
    _fallbackHex(c) {
      if (!c.fallback) return c.def;
      const base = colors.find((x) => x.key === c.fallback);
      return toHex(this._config[c.fallback]) || base.def;
    }

    _drawColors() {
      if (!this._colors) {
        const block = (c) => {
          const small = c.group === "tempo";
          const def = c.fallback ? `couleur ${c.key.slice(0, 2).toUpperCase()} ci-dessus` : c.def;
          return `
          <div class="med-color" data-key="${c.key}">
            <div class="med-color-t"><i></i>${esc(c.label)}</div>
            <div class="med-wheel"><div class="shade"></div><div class="dot"></div></div>
            <label>Luminosité <input type="range" min="10" max="100" step="1"></label>
            <div class="med-color-r"><input type="text" spellcheck="false" aria-label="Code couleur">
              <button type="button">${small ? "Par défaut" : "Couleur par défaut"}</button></div>
            <small>Par défaut : ${def}</small>
          </div>`;
        };
        const main = colors.filter((c) => !c.group);
        const tempo = colors.filter((c) => c.group === "tempo");
        this._colors = document.createElement("div");
        this._colors.innerHTML = WHEEL_STYLE + `<div class="med-colors">${main.map(block).join("")}</div>${
          tempo.length
            ? `<label class="med-tempo-t"><input type="checkbox"> Couleurs selon la couleur Tempo du jour (6 roues)</label>
               <div class="med-colors med-small" hidden>${tempo.map(block).join("")}</div>`
            : ""}`;
        this.appendChild(this._colors);
        for (const c of colors) this._bindColor(c);
        const toggle = this._colors.querySelector(".med-tempo-t input");
        if (toggle) {
          const grid = this._colors.querySelector(".med-small");
          toggle.checked = tempo.some((c) => this._config[c.key] !== undefined);
          grid.hidden = !toggle.checked;
          toggle.addEventListener("change", () => {
            grid.hidden = !toggle.checked;
            // Décocher retire les six couleurs Tempo : la carte reprend les couleurs HC / HP générales
            if (!toggle.checked && tempo.some((c) => this._config[c.key] !== undefined)) {
              const v = { ...this._config };
              for (const c of tempo) delete v[c.key];
              this._config = v;
              for (const c of colors) this._paintColor(c.key);
              this._emit();
            }
          });
        }
      }
      for (const c of colors) this._paintColor(c.key);
    }

    _bindColor(c) {
      const box = this._colors.querySelector(`[data-key="${c.key}"]`);
      const wheel = box.querySelector(".med-wheel");
      const range = box.querySelector("input[type=range]");
      const text = box.querySelector("input[type=text]");
      const current = () => hexToHsv(toHex(this._config[c.key]) || this._fallbackHex(c));
      const pick = (ev) => {
        const r = wheel.getBoundingClientRect();
        const dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2);
        const h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
        const sat = Math.min(1, Math.hypot(dx, dy) / (r.width / 2));
        this._setColor(c.key, hsvToHex(h, sat, current().v || 1));
      };
      wheel.addEventListener("pointerdown", (ev) => {
        wheel.setPointerCapture(ev.pointerId);
        this._dragging = c.key;
        pick(ev);
      });
      wheel.addEventListener("pointermove", (ev) => { if (this._dragging === c.key) pick(ev); });
      const stop = () => { this._dragging = null; };
      wheel.addEventListener("pointerup", stop);
      wheel.addEventListener("pointercancel", stop);
      range.addEventListener("input", () => {
        const { h, s } = current();
        this._setColor(c.key, hsvToHex(h, s, Number(range.value) / 100));
      });
      text.addEventListener("change", () => {
        const v = text.value.trim();
        if (!v) return this._setColor(c.key, null);
        const hex = toHex(v.startsWith("#") ? v : `#${v}`) || toHex(v);
        if (hex) this._setColor(c.key, hex);
        else this._paintColor(c.key);
      });
      box.querySelector("button").addEventListener("click", () => this._setColor(c.key, null));
    }

    _paintColor(key) {
      const c = colors.find((x) => x.key === key);
      const box = this._colors?.querySelector(`[data-key="${key}"]`);
      if (!c || !box) return;
      const chosen = toHex(this._config[key]);
      const hex = chosen || this._fallbackHex(c);
      const { h, s, v } = hexToHsv(hex);
      const dot = box.querySelector(".dot");
      const rad = (h * Math.PI) / 180;
      dot.style.left = `${50 + 50 * s * Math.cos(rad)}%`;
      dot.style.top = `${50 + 50 * s * Math.sin(rad)}%`;
      dot.style.background = hex;
      box.querySelector(".shade").style.opacity = String(1 - v);
      box.querySelector(".med-color-t i").style.background = hex;
      const range = box.querySelector("input[type=range]");
      if (document.activeElement !== range && this._dragging !== key) range.value = String(Math.round(v * 100));
      const text = box.querySelector("input[type=text]");
      const raw = this._config[key];
      if (document.activeElement !== text) text.value = raw === undefined ? "" : typeof raw === "string" ? raw : chosen || "";
      text.placeholder = this._fallbackHex(c);
    }
  };
}

/* ------------------------------------------- présentation de la carte ZLinky */

const ZL_STYLE = `<style>
ha-card { position: relative; display: block; }
.zl-msg { position: absolute; inset: 0; z-index: 5; display: flex; align-items: flex-start; justify-content: center; padding: 56px 14px 14px;
  background: color-mix(in srgb, var(--med-bg) 55%, transparent); backdrop-filter: blur(2px); border-radius: inherit; }
.zl-msg-box { display: flex; gap: 10px; align-items: flex-start; width: 100%; max-width: 440px; padding: 14px; border-radius: 14px;
  background: var(--med-bg); border: 2px solid #f0a33a; box-shadow: 0 10px 30px rgba(0, 0, 0, .45); color: var(--med-text); }
.zl-msg-box svg { width: 28px; height: 28px; flex: none; fill: #f0a33a; }
.zl-msg-t { display: grid; gap: 4px; flex: 1; min-width: 0; }
.zl-msg-t strong { font-size: calc(.95rem * var(--fs, 1)); }
.zl-msg-t span { font-size: calc(1.05rem * var(--fs, 1)); font-weight: 700; letter-spacing: .02em; overflow-wrap: anywhere; }
.zl-msg-t small { font-size: calc(.72rem * var(--fs, 1)); color: var(--med-muted); }
.zl-msg-x { flex: none; width: 34px; height: 34px; border-radius: 50%; border: 1px solid var(--med-line); background: var(--med-surface);
  color: var(--med-text); font-size: 1.3rem; line-height: 1; cursor: pointer; }
.zl-msg-x:hover, .zl-msg-x:focus-visible { border-color: #f0a33a; outline: none; }
.zl-meter { margin: 10px 12px 0; display: grid; gap: 6px; }
.zl-det { margin: 10px 12px 0; border: 1px solid var(--med-line); border-radius: 12px; overflow: hidden; }
.zl-det table { width: 100%; border-collapse: collapse; font-size: calc(.82rem * var(--fs, 1)); }
.zl-det th, .zl-det td { padding: 8px 12px; text-align: right; border-bottom: 1px solid var(--med-line); white-space: nowrap; }
.zl-det th:first-child, .zl-det td:first-child { text-align: left; white-space: normal; }
.zl-det th { color: var(--med-muted); font-weight: 500; font-size: calc(.74rem * var(--fs, 1)); }
.zl-det tfoot td { font-weight: 700; border-bottom: 0; background: var(--med-surface); }
.zl-sw { display: inline-block; width: 22px; height: 12px; border-radius: 3px; margin-right: 10px; vertical-align: middle; }
.zl-sw.k-hc { background: var(--med-hc); } .zl-sw.k-hp { background: var(--med-hp); } .zl-sw.k-base { background: var(--med-base, var(--med-hc)); }
.zl-sw.k-hc.tb-blue { background: var(--med-hc-blue, var(--med-hc)); } .zl-sw.k-hp.tb-blue { background: var(--med-hp-blue, var(--med-hp)); }
.zl-sw.k-hc.tb-white { background: var(--med-hc-white, var(--med-hc)); } .zl-sw.k-hp.tb-white { background: var(--med-hp-white, var(--med-hp)); }
.zl-sw.k-hc.tb-red { background: var(--med-hc-red, var(--med-hc)); } .zl-sw.k-hp.tb-red { background: var(--med-hp-red, var(--med-hp)); }
.zl-sw.zl-sub { background: #f1f5f9; box-shadow: inset 0 0 0 1px #94a3b8; }
/* colonne gauche du bloc du jour : peut rétrécir (la date passe à la ligne) sans pousser le coût hors de la carte */
.hero { grid-template-columns: minmax(0, 1fr) auto; }
/* carte étroite : le coût passe sous la consommation au lieu de serrer la date */
@container (max-width: 400px) {
  .hero { grid-template-columns: minmax(0, 1fr); }
  .hero-r { text-align: left; }
  .hero-r .cost-l { max-width: none; }
}
.zl-nav .hero-l em { font-style: normal; white-space: nowrap; }
.zl-nav { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; min-width: 0; }
.zl-nav .hero-l { min-width: 0; }
.zl-btn { border: 1px solid var(--med-line); background: var(--med-surface); color: var(--med-text); border-radius: 999px;
  min-width: 30px; height: 28px; padding: 0 9px; font: inherit; font-size: calc(.95rem * var(--fs, 1)); line-height: 1; cursor: pointer; }
.zl-btn:hover:not([disabled]), .zl-btn:focus-visible { border-color: var(--med-blue); outline: none; }
.zl-btn[disabled] { opacity: .35; cursor: default; }
.zl-btn.zl-today { font-size: calc(.72rem * var(--fs, 1)); color: var(--med-blue); padding: 0 8px; flex: none; }
.zl-btn { flex: none; }
.zl-btn.zl-cal { display: inline-flex; align-items: center; justify-content: center; padding: 0 7px; color: var(--med-blue); }
.zl-btn.zl-cal svg { width: 16px; height: 16px; fill: currentColor; }
.zl-btn.zl-cal.on { border-color: var(--med-blue); background: color-mix(in srgb, var(--med-blue) 16%, var(--med-surface)); }
/* sélecteur de période : par-dessus le haut de la carte, sur toute sa largeur */
.hero { position: relative; }
.zl-pick { position: absolute; z-index: 4; left: 8px; right: 8px; top: 52px; padding: 12px; border: 1px solid var(--med-line); border-radius: 12px;
  background: var(--med-bg); box-shadow: 0 8px 24px rgba(0, 0, 0, .35); display: flex; flex-direction: column; gap: 10px; }
.zl-pick-p { display: flex; flex-wrap: wrap; gap: 6px; }
.zl-pick-p button { border: 1px solid var(--med-line); background: var(--med-surface); color: var(--med-text); border-radius: 999px;
  padding: 4px 10px; font: inherit; font-size: calc(.76rem * var(--fs, 1)); cursor: pointer; }
.zl-pick-p button:hover, .zl-pick-p button:focus-visible { border-color: var(--med-blue); outline: none; }
.zl-pick-p button.on { border-color: var(--med-blue); color: var(--med-blue); font-weight: 700; }
.zl-pick-c { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: calc(.78rem * var(--fs, 1)); color: var(--med-muted); }
.zl-pick-c label { display: inline-flex; align-items: center; gap: 6px; }
.zl-pick-c input { font: inherit; color: var(--med-text); background: var(--med-surface); border: 1px solid var(--med-line);
  border-radius: 8px; padding: 3px 6px; color-scheme: light dark; }
.zl-pick-c .zl-btn { font-size: calc(.76rem * var(--fs, 1)); }
.zl-pick-c .zl-ok { color: var(--med-blue); }
.zl-pick-n { font-size: calc(.7rem * var(--fs, 1)); color: var(--med-muted); }
.zl-hours svg { height: 90px; }
.zl-hl { display: flex; justify-content: space-between; font-size: calc(.68rem * var(--fs, 1)); color: var(--med-muted); padding: 2px 2px 0; }
.zl-wait { font-size: calc(.78rem * var(--fs, 1)); color: var(--med-muted); padding: 10px 2px; }
.zl-row { display: flex; flex-wrap: wrap; gap: 6px; }
.zl-ratio { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-top: 2px; padding-top: 8px;
  border-top: 1px dashed var(--med-line); font-size: calc(.78rem * var(--fs, 1)); }
.zl-ratio-t { color: var(--med-muted); }
.zl-ratio > span[title] { display: inline-flex; align-items: baseline; gap: 6px; }
.zl-ratio small { font-size: calc(.72rem * var(--fs, 1)); color: var(--med-muted); }
.zl-ratio b { font-size: calc(.95rem * var(--fs, 1)); font-weight: 700; color: var(--med-hc-text, #8fb0f0); }
ha-card.light .zl-ratio b { color: var(--med-hc-text, #2f5fb8); }
.zl-fold { display: grid; gap: 6px; }
.zl-fold-w { margin: 10px 12px 0; }
.zl-fold-h { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border: 1px solid var(--med-line); border-radius: 10px;
  background: transparent; color: var(--med-muted); font: inherit; font-size: calc(.78rem * var(--fs, 1)); cursor: pointer; text-align: left; }
.zl-fold-h:hover, .zl-fold-h:focus-visible { border-color: var(--med-blue); color: var(--med-text); outline: none; }
.zl-fold-h em { margin-left: auto; font-style: normal; font-weight: 700; color: var(--med-text); }
.zl-fold-c { display: inline-block; transition: transform .15s; font-size: 1.1em; line-height: 1; }
.zl-fold.open .zl-fold-c { transform: rotate(90deg); }
@media (prefers-reduced-motion: reduce) { .zl-fold-c { transition: none; } }
.zl-chip { flex: 1 1 auto; min-width: 92px; padding: 6px 10px; border-radius: 10px; border: 1px solid var(--med-line);
  background: var(--med-surface); display: flex; flex-direction: column; gap: 1px; }
.zl-chip span { font-size: calc(.7rem * var(--fs, 1)); color: var(--med-muted); white-space: nowrap; }
.zl-chip b { font-size: calc(.86rem * var(--fs, 1)); font-weight: 700; white-space: nowrap; }
.zl-chip.k-hc { border-color: color-mix(in srgb, var(--med-hc) 55%, var(--med-line)); }
.zl-chip.k-hp { border-color: color-mix(in srgb, var(--med-hp) 55%, var(--med-line)); }
.zl-chip.k-hc b { color: var(--med-hc-text, #8fb0f0); }
.zl-chip.k-hp b { color: var(--med-hp-text, #eaa070); }
ha-card.light .zl-chip.k-hc b { color: var(--med-hc-text, #2f5fb8); }
ha-card.light .zl-chip.k-hp b { color: var(--med-hp-text, #b35619); }
.zl-chip[class*="tb-"] span::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
.zl-chip.tb-blue span::before { background: #3b82f6; }
.zl-chip.tb-white span::before { background: #f1f5f9; box-shadow: 0 0 0 1px #94a3b8; }
.zl-chip.tb-red span::before { background: #ef4444; }
</style>`;

/** Lectures partagées entre toutes les cartes ZLinky de la page (tableau de bord et aperçu de l'éditeur) :
 *  une même demande n'est envoyée qu'une fois par période de validité. L'historique de Home Assistant traite
 *  les lectures une par une : des lectures en double font attendre toutes les cartes de statistiques. */
const ZL_SHARED = new Map();
const zlShared = (key, ttl, fn) => {
  const hit = ZL_SHARED.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fn();
  ZL_SHARED.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (ZL_SHARED.get(key)?.promise === promise) ZL_SHARED.delete(key); });
  return promise;
};
/* ===================================================================== Eau */

const DROP_ICON = `<svg viewBox="0 0 32 32" aria-hidden="true"><path class="drop" d="M16 3.2c3.6 5 9.2 11 9.2 16.4a9.2 9.2 0 0 1-18.4 0C6.8 14.2 12.4 8.2 16 3.2z"/><path class="shine" d="M11.6 19.4a1.3 1.3 0 0 1 2.6 0 3.6 3.6 0 0 0 3 3.6 1.3 1.3 0 0 1-.4 2.6 6.2 6.2 0 0 1-5.2-6.2z"/></svg>`;

/** Litres par unité de volume (unités de volume connues de Home Assistant). */
const EAU_LITERS = { "L": 1, "l": 1, "mL": 0.001, "m³": 1000, "m3": 1000, "gal": 3.785411784, "ft³": 28.316846592, "CCF": 2831.6846592 };

/** Lecture des statistiques et conversions du compteur d'eau. Tout est ramené en litres. */
const EAU = {
  DAY: 86400000,
  HOUR: 3600000,
  dayOf: (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()),
  key: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
  /** Début d'une ligne de statistiques : nombre (ms ou s) ou date ISO selon la version de Home Assistant. */
  start(row) {
    let t = typeof row.start === "number" ? row.start : Date.parse(row.start);
    if (Number.isFinite(t) && t < 1e12) t *= 1000;
    return new Date(t);
  },
  num(v) {
    if (v === undefined || v === null || v === "") return null;
    const n = Number(typeof v === "string" ? v.replace(",", ".") : v);
    return Number.isFinite(n) ? n : null;
  },
  unit: (st) => String(st?.attributes?.unit_of_measurement || "").trim(),
  /** Nature du compteur d'après son unité : litres, m³, autre volume, débit (erreur fréquente), impulsions (sans unité) ou autre. */
  kind(st) {
    const u = EAU.unit(st);
    if (u === "L" || u === "l" || u === "mL") return "l";
    if (u === "m³" || u === "m3") return "m3";
    if (EAU_LITERS[u]) return "vol";
    if (/\//.test(u)) return "flow";
    if (!u) return "raw";
    return "other";
  },
  /** Nature retenue : celle imposée par l'option « meter » (l, m3, pulses), sinon celle de l'unité. Quand elle
   *  contredit l'unité (un module qui affiche « kWh » ou « L » alors qu'il compte autre chose), les statistiques
   *  sont lues telles quelles et multipliées par k (litres par unité lue). */
  meterOf(st, meter, pulse) {
    const natural = EAU.kind(st);
    const forced = { l: "l", m3: "m3", pulses: "raw" }[meter] || null;
    const volume = ["l", "m3", "vol"].includes(natural);
    const same = forced === null || forced === natural || (forced !== "raw" && natural === "vol");
    if (same && volume) return { kind: natural, natural, asIs: false, units: { volume: "L" }, k: 1 };
    const kind = forced || (natural === "raw" ? "raw" : natural);
    const k = kind === "m3" ? 1000 : kind === "raw" ? pulse : 1;
    return { kind, natural, asIs: true, units: null, k };
  },
  /** Valeur du compteur en litres. */
  liters(st, m) {
    const v = EAU.num(st?.state);
    if (v === null) return null;
    if (m.asIs) return v * m.k;
    return v * (EAU_LITERS[EAU.unit(st)] || 1);
  },
  /** Débit en L/min, d'après l'unité de l'entité (L/min, L/h, m³/h, m³/s, gal/min…). null si l'unité est inconnue. */
  flowLpm(st) {
    const v = EAU.num(st?.state);
    if (v === null) return null;
    const m = /^(.+?)\s*\/\s*(s|min|h|d)$/.exec(EAU.unit(st));
    if (!m) return null;
    const vol = EAU_LITERS[m[1].trim()];
    const per = { s: 1 / 60, min: 1, h: 60, d: 1440 }[m[2]];
    return vol ? (v * vol) / per : null;
  },
  /** État de l'entité de fuite : "leak", "dry" ou "unknown". Binaire (on = fuite), nombre de fuites (> 0), ou texte. */
  leakOf(st) {
    if (!st) return null;
    const s = String(st.state ?? "").trim().toLowerCase();
    if (!s || ["unknown", "unavailable", "none", "inconnu", "indisponible"].includes(s)) return "unknown";
    const n = EAU.num(s);
    if (n !== null) return n > 0 ? "leak" : "dry";
    if (/^(on|true|yes|oui|wet|leak|leaking|detected|alarm|alert|fuite|problem)/.test(s)) return "leak";
    if (/^(off|false|no|non|dry|ok|clear|normal|aucune?|sec|idle)/.test(s)) return "dry";
    return "unknown";
  },
  /** Prix de l'eau dans le tableau Énergie de Home Assistant pour cette statistique (nombre fixe ou entité de prix). */
  energyPrice(prefs, statId, hass) {
    let found = null;
    const walk = (o) => {
      if (found !== null || !o || typeof o !== "object") return;
      if (Array.isArray(o)) return o.forEach(walk);
      if (o.stat_energy_from === statId) {
        const n = positivePrice(o.number_energy_price);
        const e = o.entity_energy_price ? positivePrice(hass?.states?.[o.entity_energy_price]?.state) : null;
        found = e ?? n;
        return;
      }
      Object.values(o).forEach(walk);
    };
    walk(prefs);
    return found;
  },
};

/** Litres : sans décimale à partir de 100 L, une en dessous. */
const fmtL = (v) => (v === null || v === undefined ? "—" : fmt(v, Math.abs(v) >= 100 ? 0 : 1));
/** Débit en L/min : deux décimales sous 1 L/min (un micro-débit de 0,03 L/min ne s'affiche pas « 0,0 »). */
const fmtFlow = (v) => `${fmt(v, Math.abs(v) < 1 ? 2 : 1)} L/min`;

const EAU_DEFAULTS = {
  title: "Eau",
  entity: "",
  meter: "auto",
  pulse_volume: 1,
  index_offset: null,
  flow_entity: "",
  flow_min: 0.1,
  leak_entity: "",
  temperature_entity: "",
  frost_temperature: 3,
  battery_entity: "",
  battery_low: 20,
  price: null,
  price_entity: "",
  sanitation_price: null,
  sanitation_price_entity: "",
  currency: "€",
  energy_prices: true,
  subscription_price: null,
  night_check: true,
  night_start: 1,
  night_end: 5,
  night_min: 1,
  days: 14,
  live_minutes: 5,
  // informations affichées, chacune avec son interrupteur
  subtitle: "",
  show_subtitle: true,
  show_status: true,
  show_index: true,
  show_flow: true,
  show_leak: true,
  show_night: true,
  show_temperature: true,
  show_battery: true,
  show_price: true,
  show_sanitation: true,
  show_total_price: true,
  show_liter_price: true,
  show_cost: true,
  show_details: true,
  show_period_picker: true,
  show_scale: true,
  show_live: true,
  show_totals: true,
  show_chart: true,
  chart_totals: true,
  live_open: true,
  totals_open: true,
  chart_open: true,
  show_week: false,
  tiles_horizontal: false,
  theme: "v2",
  font_size: 100,
};

const EAU_STYLE = `<style>
.plot.tp { container-type: inline-size; margin-top: 14px; }
.plot .tot { position: absolute; transform: translate(-50%, -100%); margin-top: -2px; display: none; pointer-events: none;
  font-size: calc(.6rem * var(--fs, 1)); line-height: 1; color: var(--med-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
ha-card.water { --med-water: #3aa7ff; --med-water-shine: #d8efff; }
ha-card.water.light { --med-water: #1673b8; --med-water-shine: #ffffff; }
.brand .drop { fill: var(--eau-color, var(--med-water)); } .brand .shine { fill: var(--med-water-shine); opacity: .8; }
.chart rect.wat { fill: var(--eau-color, var(--med-water)); }
.chart rect.wat.night { fill: color-mix(in srgb, var(--eau-color, var(--med-water)) 55%, #8b5cf6); }
.legend .k-wat { background: var(--eau-color, var(--med-water)); }
.zl-sw.k-wat { background: var(--eau-color, var(--med-water)); }
.zl-sw.k-san { background: color-mix(in srgb, var(--eau-color, var(--med-water)) 45%, #7c8a9e); }
.eau-alt { font-size: calc(.85rem * var(--fs, 1)); color: var(--med-muted); margin-top: 2px; }
.eau-live { display: inline-flex; align-items: center; gap: 6px; }
.eau-live .dot.on { background: var(--med-water); box-shadow: 0 0 0 3px color-mix(in srgb, var(--med-water) 30%, transparent); animation: eau-pulse 1.6s infinite; }
.eau-live .dot.micro { background: color-mix(in srgb, var(--med-water) 55%, transparent); }
.zl-chip.k-warn { border-color: #f0a33a; } .zl-chip.k-warn b { color: #f0a33a; }
@keyframes eau-pulse { 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .eau-live .dot.on { animation: none; } }
.zl-chip.k-wat { border-color: color-mix(in srgb, var(--eau-color, var(--med-water)) 55%, var(--med-line)); }
.zl-chip.k-wat b { color: var(--eau-color, var(--med-water)); }
.zl-chip.k-alert { border-color: var(--t-red); } .zl-chip.k-alert b { color: var(--t-red); }
.zl-chip.k-ok b { color: var(--med-down); }
.zl-chip.k-cold { border-color: #f0a33a; } .zl-chip.k-cold b { color: #f0a33a; }
.eau-warn { margin: 10px 12px 0; padding: 8px 12px; border-radius: 12px; border: 1px solid #f0a33a; font-size: calc(.78rem * var(--fs, 1)); }
.eau-alert { margin: 4px 12px 8px; padding: 10px 12px; border-radius: 12px; display: flex; gap: 10px; align-items: flex-start;
  font-size: calc(.85rem * var(--fs, 1)); border: 2px solid var(--t-red); background: color-mix(in srgb, var(--t-red) 12%, transparent); }
.eau-alert.cold { border-color: #f0a33a; background: color-mix(in srgb, #f0a33a 12%, transparent); }
.eau-alert b { display: block; }
.eau-alert span { color: var(--med-muted); font-size: calc(.78rem * var(--fs, 1)); }
.eau-alert i { font-style: normal; font-size: 1.3em; line-height: 1; }
</style>`;

/** Statistiques relues toutes les 5 minutes : la consommation du jour, elle, suit l'état du compteur en direct. */
const EAU_RELOAD = 5 * 60000;
const EAU_TIMEOUT = 60000;
const EAU_DAILY_KEEP = 2;

/** Consommation par jour depuis le 1er janvier de l'an dernier. Les jours terminés ne changent plus : ils sont
 *  gardés par le navigateur et seuls les derniers jours sont redemandés (lecture lourde une seule fois). */
async function eauDaily(call, id, units, yearStart) {
  const key = `eau-card:jours:v1:${id}:${JSON.stringify(units || "brut")}`;
  const today = EAU.dayOf(new Date()).getTime();
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { kept = null; }
  const usable = kept && kept.from <= yearStart.getTime() && Array.isArray(kept.rows);
  const from = usable ? new Date(Math.max(kept.from, kept.through - EAU_DAILY_KEEP * EAU.DAY)) : yearStart;
  const fresh = (await call(from, "day", ["change"], [id], units)) || {};
  const old = usable ? kept.rows.filter((r) => r.start < from.getTime()) : [];
  const recent = (fresh[id] || []).map((r) => ({ start: EAU.start(r).getTime(), change: r.change }));
  const rows = [...old, ...recent].filter((r) => r.start >= yearStart.getTime());
  try {
    localStorage.setItem(key, JSON.stringify({ from: yearStart.getTime(), through: today, rows: rows.filter((r) => r.start < today) }));
  } catch (e) { /* stockage indisponible */ }
  return rows;
}

const EAU_NAME = /eau|water|aquaro|wasser|agua/i;

/** Compteurs d'eau proposés par l'éditeur et le message d'erreur : classe water, ou nom parlant et cumulé.
 *  Rangés du plus gros volume au plus petit : avec un compteur général et des compteurs secondaires (arrosage,
 *  piscine…), le général les inclut, c'est donc lui qui vient en premier. Les compteurs sans unité de volume suivent. */
const eauCandidates = (hass) => {
  const liters = (st) => {
    const v = EAU.num(st?.state);
    const k = EAU_LITERS[EAU.unit(st)];
    return v === null || !k ? -1 : v * k;
  };
  return Object.entries(hass?.states || {})
    .filter(([id, st]) => id.startsWith("sensor.") && ["total_increasing", "total"].includes(st.attributes?.state_class)
      && (st.attributes?.device_class === "water" || EAU_NAME.test(`${id} ${st.attributes?.friendly_name || ""}`)))
    .sort(([, a], [, b]) => liters(b) - liters(a))
    .map(([id]) => id);
};

class EauCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement("eau-card-editor");
  }

  /** Repère le compteur d'eau, puis son débit, l'entité de fuite, la température et la pile : d'abord parmi
   *  les capteurs du même appareil (un Aquaro remonte tout ensemble), sinon d'après leur nom. */
  static getStubConfig(hass) {
    const states = hass?.states || {};
    const ids = eauCandidates(hass);
    const entity = ids.find((id) => ["l", "m3"].includes(EAU.kind(states[id]))) || ids[0] || "";
    const all = Object.entries(states);
    // même appareil : registre des entités de Home Assistant, sinon même début d'entity_id (sensor.aquaro_sensor_8246…_)
    const device = hass?.entities?.[entity]?.device_id || null;
    const prefix = entity.replace(/^[^.]+\./, "").replace(/_[^_]+(_[^_]+)?$/, "");
    const sibling = (id) => id !== entity && (device ? hass?.entities?.[id]?.device_id === device
      : prefix.length >= 6 && id.replace(/^[^.]+\./, "").startsWith(`${prefix}_`));
    const pick = (test) => (all.find(([id, st]) => sibling(id) && test(id, st)) || all.find(([id, st]) => test(id, st)) || [""])[0];
    const pickSibling = (test) => (all.find(([id, st]) => sibling(id) && test(id, st)) || [""])[0];
    const named = (st, id) => EAU_NAME.test(`${id} ${st.attributes?.friendly_name || ""}`);
    const flow = pick((id, st) => id.startsWith("sensor.") && EAU.flowLpm(st) !== null
      && (st.attributes?.device_class === "volume_flow_rate" || named(st, id)));
    const leak = pick((id, st) => /^(binary_)?sensor\./.test(id)
      && (st.attributes?.device_class === "moisture" || /leak|fuite/i.test(`${id} ${st.attributes?.friendly_name || ""}`)));
    // température et pile : seulement celles du même appareil (une autre pièce ne dirait rien du compteur)
    const temperature = pickSibling((id, st) => id.startsWith("sensor.") && st.attributes?.device_class === "temperature");
    const battery = pickSibling((id, st) => id.startsWith("sensor.") && st.attributes?.device_class === "battery");
    const out = { entity, flow_entity: flow, leak_entity: leak };
    if (temperature) out.temperature_entity = temperature;
    if (battery) out.battery_entity = battery;
    return out;
  }

  setConfig(config) {
    const c = { ...EAU_DEFAULTS, ...(config || {}) };
    if (!c.entity) throw new Error("Indiquez le compteur d'eau (entity) : un capteur cumulé en L ou en m³, avec des statistiques.");
    this._config = { ...c, days: Number(c.days || EAU_DEFAULTS.days) };
    this._sig = null;
    // un réglage d'affichage ne relit pas les statistiques : seulement un changement du compteur ou de sa nature
    const dataKey = JSON.stringify([c.entity, c.meter, c.pulse_volume, !!(c.show_cost && c.energy_prices !== false)]);
    if (dataKey !== this._lastDataKey) {
      this._lastDataKey = dataKey;
      this._selected = 0;
      this._stats = null;
      this._hours = {};
      this._loadedAt = 0;
    }
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      // sélecteur de période : Échap le ferme, Entrée dans une date l'applique
      this.shadowRoot.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && this._pickOpen) { this._pickOpen = false; this._render(true); this.shadowRoot.querySelector("[data-pick]")?.focus(); return; }
        if (ev.key === "Enter" && ev.target.closest?.(".zl-pick input")) { ev.preventDefault(); this._setSpan("custom"); }
      });
      this.shadowRoot.addEventListener("click", (ev) => {
        // sélecteur de période : ouverture, raccourcis, dates « du … au … »
        if (ev.target.closest("[data-pick]")) {
          this._pickOpen = !this._pickOpen;
          this._render(true);
          if (this._pickOpen) this.shadowRoot.querySelector(".zl-pick button.on, .zl-pick button")?.focus();
          return;
        }
        const sp = ev.target.closest("[data-span]");
        if (sp) { this._setSpan(sp.dataset.span); return; }
        if (ev.target.closest(".zl-pick")) return;
        // graphique d'une période de plus de 62 jours : clic sur un mois = ce mois
        const mo = ev.target.closest("[data-mo]");
        if (mo) {
          const [y, m] = mo.dataset.mo.split("-").map(Number);
          this._span = { k: null, from: new Date(y, m - 1, 1), to: new Date(y, m, 0), unit: "month" };
          this._render(true);
          return;
        }
        // durée de l'historique choisie sur la carte
        const range = ev.target.closest("[data-days]");
        if (range) {
          this._range = { v: Number(range.dataset.days), cfg: Number(this._config.days) || 14 };
          try { localStorage.setItem("eau-card:jours", JSON.stringify(this._range)); } catch (e) { /* stockage indisponible */ }
          this._render(true);
          return;
        }
        const fold = ev.target.closest("[data-fold]");
        if (fold) {
          const k = fold.dataset.fold;
          this._folds = { ...this._folds, [k]: { open: !this._isOpen(k), cfg: this._config[`${k}_open`] !== false } };
          try { localStorage.setItem("eau-card:sections", JSON.stringify(this._folds)); } catch (e) { /* stockage indisponible */ }
          this._render(true);
          return;
        }
        const nav = ev.target.closest("[data-nav]");
        // période affichée : ‹ › passent à la période voisine
        if (nav && this._span && nav.dataset.nav !== "today") {
          this._span = this._spanShift(this._span, nav.dataset.nav === "prev" ? -1 : 1);
          this._render(true);
          return;
        }
        if (nav) {
          this._span = null;
          this._pickOpen = false;
          const max = Math.max(0, (this._all?.length || 1) - 1);
          const n = nav.dataset.nav;
          this._selected = n === "today" ? 0 : n === "prev" ? Math.min(max, this._selected + 1) : Math.max(0, this._selected - 1);
          this._render(true);
          this._loadHours();
          return;
        }
        const t = ev.target.closest("[data-i]");
        if (!t) return;
        // clic sur un jour (y compris dans le graphique d'une période) : retour au jour par jour
        this._span = null;
        this._selected = Number(t.dataset.i);
        this._render(true);
        this._loadHours();
      });
    }
    this._render(true);
  }

  set hass(hass) {
    this._hass = hass;
    const st = this._state(this._config?.entity);
    // nature du compteur changée (L ↔ impulsions) : les statistiques lues ne correspondent plus, relecture
    if (st && this._stats && this._stats.meterKey !== this._meterKey()) { this._stats = null; this._loadedAt = 0; }
    if (!this._loading && Date.now() - (this._loadedAt || 0) > EAU_RELOAD && st) this._load();
    this._render(false);
  }

  connectedCallback() {
    clearInterval(this._tick);
    // relecture des statistiques, et rafraîchissement du « il y a … min » du dernier passage d'eau
    this._tick = setInterval(() => {
      if (!this._hass) return;
      if (Date.now() - (this._loadedAt || 0) > EAU_RELOAD) this._load();
      else this._render(true);
    }, 60000);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
  }

  getCardSize() {
    return 7;
  }

  _state(id) {
    return id ? this._hass?.states?.[id] : undefined;
  }

  /** Volume d'une impulsion en litres, pour un compteur sans unité (souvent 1 L, parfois 10 L ou 0,1 L). */
  _pulse() {
    const p = EAU.num(this._config.pulse_volume);
    return p !== null && p > 0 ? p : 1;
  }

  _meter() {
    return EAU.meterOf(this._state(this._config.entity), this._config.meter, this._pulse());
  }

  _meterKey() {
    const m = this._meter();
    return `${m.kind}${m.asIs ? `-brut-${m.k}` : ""}`;
  }

  /** Statistiques par jour (depuis le 1er janvier de l'an dernier), par heure (hier et aujourd'hui), prix du tableau Énergie. */
  async _load() {
    if (!this._hass || !this._config) return;
    const st = this._state(this._config.entity);
    if (!st) return;
    this._loading = true;
    try {
      const now = new Date();
      const id = this._config.entity;
      const m = this._meter();
      const yearStart = new Date(now.getFullYear() - 1, 0, 1);
      const yesterday = new Date(EAU.dayOf(now).getTime() - EAU.DAY);
      const timed = (promise) => Promise.race([promise, new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Home Assistant ne répond pas (historique occupé), nouvel essai dans 5 minutes")), EAU_TIMEOUT))]);
      const call = (start, period, types, statistic_ids, u) => timed(
        this._hass.callWS({
          type: "recorder/statistics_during_period",
          start_time: start.toISOString(),
          end_time: now.toISOString(),
          statistic_ids,
          period,
          types,
          ...(u ? { units: u } : {}),
        }));
      const ttl = EAU_RELOAD - 30000;
      const sk = `${id}|${this._meterKey()}`;
      const daily = await zlShared(`eau-jours|${sk}`, ttl, () => eauDaily(call, id, m.units, yearStart));
      const hourly = await zlShared(`eau-heures|${sk}`, ttl, () => call(yesterday, "hour", ["change", "state"], [id], m.units));
      let prefs = null;
      if (this._config.show_cost && this._config.energy_prices !== false) {
        prefs = await zlShared("prix", ttl, () => this._hass.callWS({ type: "energy/get_prefs" })).catch(() => null);
      }
      // tout est ramené en litres (k = litres par unité lue)
      const k = m.k;
      const scale = (r) => ({ start: EAU.start(r).getTime(), change: Number.isFinite(r.change) ? r.change * k : null, state: Number.isFinite(r.state) ? r.state * k : null });
      this._stats = {
        meterKey: this._meterKey(),
        daily: (daily || []).map((r) => ({ start: r.start, change: Number.isFinite(r.change) ? r.change * k : null })),
        hourly: ((hourly || {})[id] || []).map(scale),
        prefs,
        at: now,
      };
      this._error = null;
    } catch (e) {
      this._error = e?.message || String(e);
    }
    this._loading = false;
    this._loadedAt = Date.now();
    this._render(true);
  }

  _signature() {
    const c = this._config;
    const ids = [c.entity, c.flow_entity, c.leak_entity, c.temperature_entity, c.battery_entity, c.price_entity, c.sanitation_price_entity];
    // la minute courante : « il y a … min » et « eau en cours » se mettent à jour
    return `${c.theme}|${this._hass?.themes?.darkMode}|${this._loadedAt}|${Math.floor(Date.now() / 60000)}|`
      + ids.map((id) => this._state(id)?.last_updated || "-").join("|");
  }

  /** Symbole de la monnaie, échappé pour le HTML. */
  get _cur() {
    return esc(currencyOf(this._config));
  }

  /** Montant avec deux décimales et le symbole de la monnaie. */
  _money(n) {
    return n === null || n === undefined ? "—" : `${fmt(n, 2)}\u00a0${this._cur}`;
  }

  /** Prix d'un m³ : saisi dans la carte, sinon lu dans une entité (prix au litre si son unité le dit). */
  _priceOf(fixedValue, entityId) {
    const fixed = positivePrice(fixedValue);
    if (fixed !== null) return { value: fixed, src: "saisi dans la carte" };
    const st = this._state(entityId);
    const v = st ? positivePrice(st.state) : null;
    if (v === null) return null;
    const perLiter = /\/\s*l$/i.test(EAU.unit(st));
    return { value: perLiter ? v * 1000 : v, src: `lu dans ${entityId}` };
  }

  /** Prix de l'eau potable (au m³) : carte, entité, sinon prix de l'eau du tableau Énergie. */
  _price() {
    const c = this._config;
    const own = this._priceOf(c.price, c.price_entity);
    if (own) return own;
    if (c.energy_prices !== false && this._stats?.prefs) {
      const e = EAU.energyPrice(this._stats.prefs, c.entity, this._hass);
      if (e !== null) return { value: e, src: "du tableau Énergie", energy: true };
    }
    return null;
  }

  /** Jours, du plus récent (aujourd'hui, en direct) au plus ancien, en litres. */
  _days() {
    const s = this._stats;
    const now = new Date();
    const today = EAU.dayOf(now);
    const byDay = new Map();
    const day = (date) => {
      const k = EAU.key(date);
      if (!byDay.has(k)) byDay.set(k, { date, l: 0 });
      return byDay.get(k);
    };
    for (const row of s.daily) {
      const d = EAU.dayOf(new Date(row.start));
      if (d >= today || row.change === null) continue;
      day(d).l += row.change;
    }
    // Aujourd'hui : heures déjà enregistrées + écart entre le compteur actuel et la dernière heure enregistrée
    const t = day(today);
    t.today = true;
    let sum = 0, sameTime = 0, last = null;
    const dayAgo = now.getTime() - EAU.DAY;
    for (const row of s.hourly) {
      if (row.start >= today.getTime()) { if (row.change !== null) sum += row.change; }
      else if (row.start + EAU.HOUR <= dayAgo && row.change !== null) sameTime += row.change;
      last = row;
    }
    const cur = EAU.liters(this._state(this._config.entity), this._meter());
    const delta = cur !== null && last && last.state !== null ? Math.max(0, cur - last.state) : 0;
    if (delta && last.start + EAU.HOUR >= today.getTime()) sum += delta;
    t.l = sum;
    this._yesterdaySameTime = sameTime;
    this._hourNow = delta;
    this._current = cur;
    const all = [...byDay.values()].sort((a, b) => b.date - a.date);
    all.forEach((d) => { d.m3 = d.l / 1000; });
    return all;
  }

  /** Totaux et comparaisons jusqu'à hier (jours complets), en litres. Une période de comparaison n'est retenue
   *  que si les statistiques la couvrent presque entièrement (au moins 90 % des jours). */
  _aggregates(all) {
    const now = new Date();
    const today = new Date(EAU.dayOf(now).getTime() - EAU.DAY);
    const sum = (from, to, cover = 0) => {
      const sel = all.filter((d) => !d.today && d.date >= from && d.date <= to);
      const span = Math.round((EAU.dayOf(to) - EAU.dayOf(from)) / EAU.DAY) + 1;
      if (!sel.length || sel.length < cover * span) return null;
      return sel.reduce((t, d) => t + d.l, 0);
    };
    const y = now.getFullYear(), m = now.getMonth();
    const evo = (cur, ref) => (cur !== null && ref ? ((cur - ref) / ref) * 100 : null);
    const lm = sum(new Date(y, m - 1, 1), new Date(y, m, 0));
    const lmLy = sum(new Date(y - 1, m - 1, 1), new Date(y - 1, m, 0), 0.9);
    const cy = sum(new Date(y, 0, 1), today);
    const cyLy = sum(new Date(y - 1, 0, 1), new Date(y - 1, today.getMonth(), today.getDate()), 0.9);
    const last30 = all.filter((d) => !d.today).slice(0, 30);
    // semaine du lundi à maintenant (aujourd'hui compris) ; comparaison sur les jours complets seulement, donc pas le lundi.
    // jours comptés au calendrier : une semaine de changement d'heure ne décale rien
    const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const day0 = EAU.dayOf(now), yest = plus(day0, -1), wMon = plus(day0, -((day0.getDay() + 6) % 7));
    const wDone = yest >= wMon ? sum(wMon, yest) : null;
    const wLive = all.find((d) => d.today)?.l ?? null;
    const wSame = yest >= wMon && sum(wMon, yest, 1) !== null ? sum(plus(wMon, -7), plus(yest, -7), 1) : null;
    return {
      week_monday: wMon,
      current_week: wDone === null && wLive === null ? null : (wDone || 0) + (wLive || 0),
      current_week_done: wDone,
      last_week_same: wSame,
      last_week: sum(plus(wMon, -7), plus(wMon, -1)),
      current_month: m === today.getMonth() ? sum(new Date(y, m, 1), today) : null,
      current_month_last_year: sum(new Date(y - 1, m, 1), new Date(y - 1, m + 1, 0), 0.9),
      last_month: lm,
      last_month_last_year: lmLy,
      monthly_evolution: evo(lm, lmLy),
      current_year: cy,
      current_year_last_year: cyLy,
      yearly_evolution: evo(cy, cyLy),
      avg30: last30.length ? last30.reduce((t, d) => t + d.l, 0) / last30.length : null,
      avg30_days: last30.length,
    };
  }

  /** Plage de nuit surveillée (heures entières, début < fin), null si mal réglée. */
  _nightRange() {
    const s = Math.round(Number(this._config.night_start)), e = Math.round(Number(this._config.night_end));
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e > 24 || s >= e) return null;
    return { s, e };
  }

  /** Débit continu la nuit : chaque heure de la plage a consommé au moins night_min litres (fuite probable,
   *  chasse d'eau qui coule, robinet mal fermé). Nuit la plus récente terminée, d'après les statistiques par heure. */
  _night() {
    const c = this._config;
    const r = this._nightRange();
    if (c.night_check === false || !r) return null;
    const now = new Date();
    const today = EAU.dayOf(now).getTime();
    const base = now.getHours() >= r.e ? today : today - EAU.DAY;
    const hours = [];
    for (let h = r.s; h < r.e; h++) {
      const from = base + h * EAU.HOUR;
      const rows = this._stats.hourly.filter((x) => x.start >= from && x.start < from + EAU.HOUR && x.change !== null);
      hours.push(rows.length ? rows.reduce((t, x) => t + x.change, 0) : null);
    }
    if (hours.some((v) => v === null)) return null;
    const min = Math.max(0.01, EAU.num(c.night_min) ?? EAU_DEFAULTS.night_min);
    const total = hours.reduce((t, v) => t + v, 0);
    return { ...r, total, low: Math.min(...hours), leak: hours.every((v) => v >= min), today: base === today, min };
  }

  _render(force) {
    if (!this._config || !this._hass || !this.shadowRoot) return;
    // sélecteur ouvert : pas de redessin automatique, qui fermerait les champs de date en cours de saisie
    if (!force && this._pickOpen) return;
    const sig = this._signature();
    if (!force && sig === this._sig) return;
    this._sig = sig;
    const c = this._config;
    const mode = `${themeClass(c.theme, this._hass)} water`;
    const style = eauStyle(c);
    const main = this._state(c.entity);
    if (!main) {
      const found = eauCandidates(this._hass).slice(0, 12);
      this.shadowRoot.innerHTML = `${STYLE}${EAU_STYLE}<ha-card class="${mode}"${style}><div class="empty">
        <strong>Compteur introuvable : ${esc(c.entity)}</strong>
        <span>Choisissez dans l'éditeur le capteur cumulé de votre compteur d'eau (L ou m³, classe d'état <code>total_increasing</code>).</span>
        ${found.length ? `<span>Compteurs trouvés : ${found.map((id) => `<code>${esc(id)}</code>`).join(", ")}</span>` : ""}</div></ha-card>`;
      return;
    }
    if (!this._stats) {
      if (!this._loading && !this._loadedAt) this._load();
      this.shadowRoot.innerHTML = `${STYLE}${EAU_STYLE}<ha-card class="${mode}"${style}><div class="empty">
        <strong>${this._error ? "Statistiques illisibles" : "Lecture des statistiques…"}</strong>
        ${this._error ? `<span>${esc(this._error)}</span>` : ""}
        ${EAU.kind(main) === "flow" ? `<span>${esc(c.entity)} est un débit (${esc(EAU.unit(main))}), pas un compteur cumulé : choisissez la consommation cumulée (en L ou en m³).</span>` : ""}</div></ha-card>`;
      return;
    }
    const all = this._days();
    const price = c.show_cost ? this._price() : null;
    const san = c.show_cost ? this._priceOf(c.sanitation_price, c.sanitation_price_entity) : null;
    const sub = c.show_cost ? positivePrice(c.subscription_price) : null;
    this._priceInfo = price;
    this._sanInfo = san;
    this._subscription = sub;
    all.forEach((d) => {
      d.waterCost = price ? d.m3 * price.value : null;
      d.sanCost = san ? d.m3 * san.value : null;
      d.cost = d.waterCost !== null || d.sanCost !== null ? (d.waterCost || 0) + (d.sanCost || 0) : null;
      if (sub !== null) {
        const full = sub / new Date(d.date.getFullYear(), d.date.getMonth() + 1, 0).getDate();
        d.sub = d.today ? (full * (Date.now() - d.date.getTime())) / EAU.DAY : full;
        d.cost = (d.cost || 0) + d.sub;
      }
    });
    this._all = all;
    if (this._selected >= all.length) this._selected = 0;
    const shown = all.slice(0, Math.max(1, Math.min(this._viewDays(), all.length)));
    const a = this._aggregates(all);
    const night = this._night();
    this._nightInfo = night;
    if (c.show_period_picker === false) this._span = null;
    const span = this._span ? this._spanSum(this._span.from, this._span.to) : null;
    const monthName = cap(new Date().toLocaleDateString("fr-FR", { month: "long" }));
    const m3 = (l, digits = 2) => (l === null ? "—" : fmt(l / 1000, digits));
    this.shadowRoot.innerHTML = `${STYLE}${ZL_STYLE}${EAU_STYLE}<ha-card class="${mode}"${style}>
      ${this._header()}
      ${this._alerts(night)}
      ${span ? this._spanHero(span) : this._hero(all[this._selected], all[this._selected + 1])}
      ${span ? this._spanChart(span) : this._hoursChart(all[this._selected])}
      ${c.show_details !== false ? this._details(span || all[this._selected]) : ""}
      ${c.show_live === false ? "" : this._live(price, san, night)}
      ${c.show_totals === false ? "" : this._fold("totals", "Semaine, mois et année",
        [a.current_month !== null ? `${monthName} ${m3(a.current_month)} m³` : "",
          a.current_year !== null ? `Année ${m3(a.current_year, 1)} m³` : ""].filter(Boolean).join(" · "),
        this._tiles(a))}
      ${c.show_chart === false ? "" : this._fold("chart", "Historique",
        `${shown.length} jours · ${m3(shown.reduce((t, d) => t + d.l, 0))} m³`, this._chart(shown))}
      ${this._warnings()}
      ${this._footer(price, san)}
    </ha-card>`;
  }

  /* ---------------------------------------------------------- en-tête */

  /** Débit instantané en L/min (entité de débit), null sans entité ou unité inconnue. */
  _flow() {
    return EAU.flowLpm(this._state(this._config.flow_entity));
  }

  _header() {
    const c = this._config;
    const st = this._state(c.entity);
    const changed = Date.parse(st?.last_changed || "") || 0;
    const mins = changed ? Math.max(0, Math.floor((Date.now() - changed) / 60000)) : null;
    const lim = Math.max(1, Number(c.live_minutes) || EAU_DEFAULTS.live_minutes);
    const flow = this._flow();
    // avec une entité de débit, c'est elle qui dit si l'eau coule (à partir du seuil flow_min) ; sinon, les changements du compteur
    const on = flow !== null ? flow >= this._flowMin() : mins !== null && mins < lim;
    // micro-débit : sous le seuil mais pas nul (bruit d'un capteur à ultrasons, ou goutte-à-goutte)
    const micro = flow !== null && !on && flow > 0;
    const ago = mins === null ? "" : mins < 1 ? "à l'instant" : mins < 60 ? `il y a ${mins} min` : mins < 1440 ? `il y a ${Math.floor(mins / 60)} h` : `il y a ${Math.floor(mins / 1440)} j`;
    const value = flow !== null && (on || micro) ? fmtFlow(flow) : ago;
    const label = on ? "Eau en cours" : micro ? "Micro-débit" : "À l'arrêt";
    const tip = micro ? `Débit sous le seuil de ${fmtFlow(this._flowMin())} : bruit du capteur ou goutte-à-goutte. Dernier changement du compteur ${ago}`
      : `Dernier changement du compteur ${ago}`;
    return `<header>
      <div class="brand">${DROP_ICON}
        <div><div class="title">${esc(c.title)}</div>${c.show_subtitle !== false ? `<div class="sub">${esc(c.subtitle || st?.attributes?.friendly_name || c.entity)}</div>` : ""}</div>
      </div>
      ${c.show_status === false ? "" : `<div class="pill" title="${esc(tip)}">
        <span class="eau-live"><span class="dot${on ? " on" : micro ? " micro" : ""}"></span><span class="pill-l">${label}</span></span>
        ${value ? `<span class="pill-v">${esc(value)}</span>` : ""}
      </div>`}
    </header>`;
  }

  /** Bandeaux d'alerte : fuite signalée par l'entité, débit continu la nuit, risque de gel. */
  _alerts(night) {
    const c = this._config;
    const out = [];
    const leakSt = this._state(c.leak_entity);
    if (EAU.leakOf(leakSt) === "leak") {
      out.push(`<div class="eau-alert" role="alert"><i>⚠</i><div><b>Fuite signalée</b><span>${esc(leakSt.attributes?.friendly_name || c.leak_entity)} : ${esc(leakSt.state)}</span></div></div>`);
    }
    if (night?.leak) {
      out.push(`<div class="eau-alert" role="alert"><i>⚠</i><div><b>Débit continu ${night.today ? "cette nuit" : "la nuit dernière"} : fuite possible</b>
        <span>De ${night.s} h à ${night.e} h, l'eau a coulé chaque heure (${fmtL(night.total)} L en tout, au moins ${fmtL(night.low)} L par heure). Vérifiez chasse d'eau, robinets et ballon d'eau chaude.</span></div></div>`);
    }
    const t = this._temp();
    if (t !== null && t <= this._frost()) {
      out.push(`<div class="eau-alert cold" role="alert"><i>❄</i><div><b>Risque de gel : ${fmt(t, 1)} °C</b>
        <span>Protégez le compteur et les tuyaux (isolant, robinet de purge).</span></div></div>`);
    }
    const b = this._battery();
    if (b !== null && b <= this._batteryLow()) {
      out.push(`<div class="eau-alert cold" role="alert"><i>🔋</i><div><b>Pile du capteur faible : ${fmt(b, 0)} %</b>
        <span>Changez-la bientôt : sans pile, plus de relevé ni d'alerte de fuite.</span></div></div>`);
    }
    return out.join("");
  }

  /** Température ambiante en °C (entité facultative), null sinon. */
  _temp() {
    const st = this._state(this._config.temperature_entity);
    const v = EAU.num(st?.state);
    if (v === null) return null;
    return /°?F$/.test(EAU.unit(st)) ? ((v - 32) * 5) / 9 : v;
  }

  _frost() {
    const f = EAU.num(this._config.frost_temperature);
    return f === null ? EAU_DEFAULTS.frost_temperature : f;
  }

  /** Seuil de débit en L/min à partir duquel l'eau « coule » (en dessous : micro-débit). */
  _flowMin() {
    const f = EAU.num(this._config.flow_min);
    return f === null || f < 0 ? EAU_DEFAULTS.flow_min : f;
  }

  /** Charge de la pile du capteur en % (entité facultative), null sinon. */
  _battery() {
    const v = EAU.num(this._state(this._config.battery_entity)?.state);
    return v === null ? null : Math.max(0, Math.min(100, v));
  }

  _batteryLow() {
    const b = EAU.num(this._config.battery_low);
    return b === null ? EAU_DEFAULTS.battery_low : b;
  }

  /* ----------------------------------------------------------- le jour */

  _hero(day, prev) {
    if (!day) return "";
    const live = !!day.today;
    const ref = live ? this._yesterdaySameTime : prev?.l;
    const evo = ref > 0 ? ((day.l - ref) / ref) * 100 : null;
    const when = day.date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    return `<section class="hero">
      <div>
        ${this._navBar({ label: cap(day.date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })), title: cap(when),
          live, unit: "Jour", noPrev: this._selected >= (this._all?.length || 1) - 1, noNext: live, today: !live })}
        <div class="hero-v">${fmtL(day.l)}<span>L</span></div>
        <div class="eau-alt">${fmt(day.m3, 3)} m³</div>
        ${evo !== null ? `<div class="evo ${evo > 0 ? "up" : "down"}">${evo > 0 ? "+" : ""}${fmt(evo, 1)} % ${live ? "par rapport à hier à la même heure" : "par rapport à la veille"}</div>` : ""}
        ${prev ? `<div class="hero-p">${live ? "Hier" : "Veille"} : ${fmtL(prev.l)} L${prev.cost !== null && prev.cost !== undefined ? ` · ${this._money(prev.cost)}` : ""}</div>` : ""}
      </div>
      <div class="hero-r">
        ${!this._config.show_cost ? "" : day.cost !== null && day.cost !== undefined
          ? `<div class="cost">${this._money(day.cost)}</div><div class="cost-l">${live ? "coût depuis minuit" : "coût de la journée"}${[day.sanCost ? `assainissement ${this._money(day.sanCost)}` : "", day.sub ? `abonnement ${this._money(day.sub)}` : ""].filter(Boolean).map((x, k) => (k ? ` et ${x}` : `, dont ${x}`)).join("")}</div>`
          : `<div class="cost none">—</div><div class="cost-l">prix du m³ introuvable (carte, entité ou tableau Énergie)</div>`}
        ${live && this._hourNow ? `<div class="hero-p">Depuis la dernière heure : ${fmtL(this._hourNow)} L</div>` : ""}
      </div>
    </section>`;
  }

  /** Barre du haut : ‹ jour ou période › , calendrier (sélecteur de période) et retour à aujourd'hui. */
  _navBar({ label, title, live, unit, noPrev, noNext, today }) {
    const pick = this._config.show_period_picker !== false;
    const e = unit === "Période" || unit === "Semaine" || unit === "Année" ? "e" : "";
    return `<div class="zl-nav">
          <button class="zl-btn" data-nav="prev" title="${unit} précédent${e}" aria-label="${unit} précédent${e}"${noPrev ? " disabled" : ""}>‹</button>
          <span class="hero-l" title="${esc(title)}">${esc(label)}${live ? " <em>· en cours</em>" : ""}</span>
          <button class="zl-btn" data-nav="next" title="${unit} suivant${e}" aria-label="${unit} suivant${e}"${noNext ? " disabled" : ""}>›</button>
          ${pick ? `<button class="zl-btn zl-cal${this._pickOpen ? " on" : ""}" data-pick title="Choisir un jour ou une période" aria-label="Choisir un jour ou une période" aria-expanded="${!!this._pickOpen}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14v10zM5 8V6h14v2H5zm2 4h5v5H7v-5z"/></svg></button>` : ""}
          ${today ? `<button class="zl-btn zl-today" data-nav="today">Aujourd'hui</button>` : ""}
        </div>${pick && this._pickOpen ? this._picker() : ""}`;
  }

  /* ------------------------------------------------ période choisie (sélecteur de dates, comme la carte ZLinky) */

  /** Raccourcis du sélecteur. unit : la flèche passe à la semaine, au mois ou à l'année d'avant / d'après ;
   *  sans unit, à la période de même durée. */
  _spanPresets() {
    const t = EAU.dayOf(new Date()), y = t.getFullYear(), m = t.getMonth();
    const add = (n) => new Date(y, m, t.getDate() + n);
    const dow = (t.getDay() + 6) % 7;
    return [
      { k: "today", label: "Aujourd'hui" },
      { k: "yesterday", label: "Hier" },
      { k: "week", label: "Cette semaine", from: add(-dow), to: add(6 - dow), unit: "week" },
      { k: "month", label: "Ce mois-ci", from: new Date(y, m, 1), to: new Date(y, m + 1, 0), unit: "month" },
      { k: "lastmonth", label: "Mois dernier", from: new Date(y, m - 1, 1), to: new Date(y, m, 0), unit: "month" },
      { k: "year", label: "Cette année", from: new Date(y, 0, 1), to: new Date(y, 11, 31), unit: "year" },
      { k: "lastyear", label: "L'an dernier", from: new Date(y - 1, 0, 1), to: new Date(y - 1, 11, 31), unit: "year" },
      { k: "7", label: "7 derniers jours", from: add(-6), to: t },
      { k: "30", label: "30 derniers jours", from: add(-29), to: t },
      { k: "365", label: "365 derniers jours", from: add(-364), to: t },
    ];
  }

  _picker() {
    const all = this._all || [];
    const oldest = all.length ? all[all.length - 1].date : EAU.dayOf(new Date());
    const s = this._span, d = all[this._selected]?.date || EAU.dayOf(new Date());
    const from = s ? s.from : d, to = s ? s.to : d;
    const now = EAU.dayOf(new Date());
    const today = EAU.key(now), min = EAU.key(oldest);
    const on = (p) => (s ? s.k === p.k : (p.k === "today" && this._selected === 0) || (p.k === "yesterday" && all[this._selected]?.date?.getTime() === now.getTime() - EAU.DAY));
    return `<div class="zl-pick" role="dialog" aria-label="Choisir un jour ou une période">
      <div class="zl-pick-p">${this._spanPresets().map((p) => `<button type="button" data-span="${p.k}" class="${on(p) ? "on" : ""}">${esc(p.label)}</button>`).join("")}</div>
      <div class="zl-pick-c">
        <label>Du <input type="date" name="from" min="${min}" max="${today}" value="${EAU.key(from)}"></label>
        <label>au <input type="date" name="to" min="${min}" max="${today}" value="${EAU.key(to > now ? now : to)}"></label>
        <button type="button" class="zl-btn zl-ok" data-span="custom">Afficher</button>
        <button type="button" class="zl-btn" data-pick>Fermer</button>
      </div>
      <div class="zl-pick-n">Données disponibles depuis le ${oldest.getDate() === 1 ? "1er " : `${oldest.getDate()} `}${esc(oldest.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }))}.</div>
    </div>`;
  }

  /** Choix fait dans le sélecteur : un jour (retour au jour par jour) ou une période. */
  _setSpan(k) {
    const all = this._all || [];
    const today = EAU.dayOf(new Date());
    const dayIdx = (t) => all.findIndex((d) => d.date && d.date.getTime() === t.getTime());
    let span = null, idx = null;
    if (k === "today") idx = 0;
    else if (k === "yesterday") idx = dayIdx(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1));
    else if (k === "custom") {
      const read = (n) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.shadowRoot.querySelector(`.zl-pick input[name="${n}"]`)?.value || "");
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
      };
      let a = read("from"), b = read("to");
      if (!a || !b) return;
      if (a > b) [a, b] = [b, a];
      if (a.getTime() === b.getTime()) idx = dayIdx(a);
      else span = { k, from: a, to: b, unit: null };
      if (idx === -1) return;
    } else {
      const p = this._spanPresets().find((x) => x.k === k);
      if (!p) return;
      span = { k, from: p.from, to: p.to, unit: p.unit || null };
    }
    if (idx === -1) idx = 0;
    this._pickOpen = false;
    this._span = span;
    if (!span) this._selected = idx;
    this._render(true);
    if (!span) this._loadHours();
  }

  /** Période voisine : semaine, mois ou année d'avant / d'après, sinon même nombre de jours. */
  _spanShift(s, dir) {
    if (s.unit === "month") {
      const f = new Date(s.from.getFullYear(), s.from.getMonth() + dir, 1);
      return { ...s, k: null, from: f, to: new Date(f.getFullYear(), f.getMonth() + 1, 0) };
    }
    if (s.unit === "year") {
      const y = s.from.getFullYear() + dir;
      return { ...s, k: null, from: new Date(y, 0, 1), to: new Date(y, 11, 31) };
    }
    const n = Math.round((s.to - s.from) / EAU.DAY) + 1;
    const at = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * n);
    return { ...s, k: null, from: at(s.from), to: at(s.to) };
  }

  /** Somme des jours d'une période : litres, m³, coûts (connus seulement si chaque jour l'est). */
  _spanSum(from, to) {
    const a = from.getTime(), b = to.getTime();
    const days = (this._all || []).filter((d) => d.date && d.date.getTime() >= a && d.date.getTime() <= b);
    const sum = (k) => (days.some((d) => d[k] !== null && d[k] !== undefined) ? days.reduce((t, d) => t + (d[k] || 0), 0) : null);
    const known = (k) => days.length > 0 && days.every((d) => (d[k] !== null && d[k] !== undefined) || !d.l);
    const total = (k) => (known(k) ? days.reduce((t, d) => t + (d[k] || 0), 0) : null);
    return { date: from, from, to, days, l: sum("l") || 0, m3: sum("m3") || 0, sub: sum("sub"),
      waterCost: total("waterCost"), sanCost: total("sanCost"), cost: total("cost"), span: true };
  }

  _spanLabel(s) {
    if (s.unit === "month") return cap(s.from.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }));
    if (s.unit === "year") return `Année ${s.from.getFullYear()}`;
    const o = { day: "numeric", month: "short" };
    const sameY = s.from.getFullYear() === s.to.getFullYear();
    return `${s.unit === "week" ? "Semaine du" : "Du"} ${s.from.toLocaleDateString("fr-FR", sameY ? o : { ...o, year: "numeric" })} au ${s.to.toLocaleDateString("fr-FR", { ...o, year: "numeric" })}`;
  }

  /** Haut de la carte pour une période : total, coût, comparaison avec la période précédente de même durée. */
  _spanHero(p) {
    const s = this._span;
    const today = EAU.dayOf(new Date());
    const live = s.from <= today && s.to >= today;
    // période précédente : même durée écoulée (une période en cours se compare à son début équivalent)
    const prevS = this._spanShift(s, -1);
    const elapsed = Math.round((Math.min(s.to, today) - s.from) / EAU.DAY);
    const prevTo = new Date(prevS.from.getFullYear(), prevS.from.getMonth(), prevS.from.getDate() + elapsed);
    const prev = this._spanSum(prevS.from, prevTo < prevS.to ? prevTo : prevS.to);
    const evo = prev.l > 0 && prev.days.length ? ((p.l - prev.l) / prev.l) * 100 : null;
    const all = this._all || [];
    const oldest = all.length ? all[all.length - 1].date : today;
    const n = p.days.length;
    const label = this._spanLabel(s);
    return `<section class="hero zl-span">
      <div>
        ${this._navBar({ label, title: `${label} (${n} jour${n > 1 ? "s" : ""} relevé${n > 1 ? "s" : ""})`, live,
          unit: s.unit === "month" ? "Mois" : s.unit === "year" ? "Année" : s.unit === "week" ? "Semaine" : "Période",
          noPrev: s.from <= oldest, noNext: s.to >= today, today: true })}
        <div class="hero-v">${fmtL(p.l)}<span>L</span></div>
        <div class="eau-alt">${fmt(p.m3, p.m3 >= 100 ? 1 : 3)} m³</div>
        ${evo !== null ? `<div class="evo ${evo > 0 ? "up" : "down"}">${evo > 0 ? "+" : ""}${fmt(evo, 1)} % par rapport à la période précédente${live ? " (même durée)" : ""}</div>` : ""}
        ${n ? `<div class="hero-p">${n} jour${n > 1 ? "s" : ""} · moyenne ${fmtL(p.l / n)} L par jour</div>` : `<div class="hero-p">Aucune donnée sur cette période</div>`}
        ${prev.days.length ? `<div class="hero-p">Période précédente : ${fmtL(prev.l)} L${prev.cost !== null ? ` · ${this._money(prev.cost)}` : ""}</div>` : ""}
      </div>
      <div class="hero-r">
        ${!this._config.show_cost ? "" : p.cost !== null
          ? `<div class="cost">${this._money(p.cost)}</div><div class="cost-l">coût de la période${[p.sanCost ? `assainissement ${this._money(p.sanCost)}` : "", p.sub ? `abonnement ${this._money(p.sub)}` : ""].filter(Boolean).map((x, k) => (k ? ` et ${x}` : `, dont ${x}`)).join("")}</div>`
          : `<div class="cost none">—</div><div class="cost-l">${n ? "coût inconnu pour certains jours" : "aucun jour relevé"}</div>`}
      </div>
    </section>`;
  }

  /** Graphique de la période : une barre par jour (jusqu'à 62 jours, clic = ce jour), sinon une par mois (clic = ce mois). */
  _spanChart(p) {
    if (!p.days.length) return "";
    if (p.days.length <= 62) {
      return this._chart(p.days, { head: "Jour par jour", index: (d) => (this._all || []).indexOf(d) });
    }
    const byMonth = new Map();
    for (const d of p.days) {
      const k = `${d.date.getFullYear()}-${d.date.getMonth()}`;
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k).push(d);
    }
    const months = [...byMonth.values()].map((ds) => {
      const f = ds[0].date;
      const m = this._spanSum(new Date(f.getFullYear(), f.getMonth(), 1), new Date(f.getFullYear(), f.getMonth() + 1, 0));
      m.date = new Date(f.getFullYear(), f.getMonth(), 1);
      return m;
    });
    // jours du plus récent au plus ancien : les mois aussi, comme le graphique les attend
    return this._chart(months, { head: "Mois par mois", months: true });
  }

  /** Détail du jour : eau potable, assainissement, abonnement, total. */
  _details(day) {
    if (!day || (!this._config.show_cost && !day.sub)) return "";
    const p = this._priceInfo, s = this._sanInfo;
    const rows = [`<tr><td><i class="zl-sw k-wat"></i>${s ? "Eau potable" : "Eau"}${p ? ` · ${fmt(p.value, 4)} ${this._cur}/m³` : ""}</td>
      <td>${fmtL(day.l)} L</td><td>${day.waterCost !== null ? this._money(day.waterCost) : "—"}</td></tr>`];
    if (s) rows.push(`<tr><td><i class="zl-sw k-san"></i>Assainissement · ${fmt(s.value, 4)} ${this._cur}/m³</td><td>${fmtL(day.l)} L</td><td>${this._money(day.sanCost)}</td></tr>`);
    if (day.sub) rows.push(`<tr><td><i class="zl-sw zl-sub"></i>Abonnement${day.today ? " (au prorata de l'heure)" : ""}</td><td>—</td><td>${this._money(day.sub)}</td></tr>`);
    return `<section class="zl-det">
      <table>
        <thead><tr><th>Poste</th><th>Volume</th><th>Coût</th></tr></thead>
        <tbody>${rows.join("")}</tbody>
        <tfoot><tr><td>Total</td><td>${fmtL(day.l)} L</td><td>${day.cost !== null && day.cost !== undefined ? this._money(day.cost) : "—"}</td></tr></tfoot>
      </table>
    </section>`;
  }

  /* ----------------------------------------------------- heure par heure */

  /** Heure par heure du jour affiché : hier et aujourd'hui sont déjà lus, les autres jours à la demande. */
  async _loadHours() {
    const d = this._all?.[this._selected];
    if (!d || !this._hass || !this._stats) return;
    const key = EAU.key(d.date);
    this._hours = this._hours || {};
    if (this._hours[key] || d.today || d.date.getTime() === EAU.dayOf(new Date()).getTime() - EAU.DAY) return;
    this._hours[key] = "loading";
    const m = this._meter();
    try {
      const res = await this._hass.callWS({
        type: "recorder/statistics_during_period",
        start_time: d.date.toISOString(),
        end_time: new Date(d.date.getTime() + EAU.DAY).toISOString(),
        statistic_ids: [this._config.entity],
        period: "hour",
        types: ["change"],
        ...(m.units ? { units: m.units } : {}),
      });
      this._hours[key] = (res?.[this._config.entity] || []).map((r) => ({ start: EAU.start(r).getTime(), change: Number.isFinite(r.change) ? r.change * m.k : null }));
    } catch (e) {
      delete this._hours[key];
    }
    this._render(true);
  }

  _hoursChart(day) {
    if (!day || !this._stats) return "";
    const start = day.date.getTime();
    const recent = day.today || start === EAU.dayOf(new Date()).getTime() - EAU.DAY;
    const src = recent ? this._stats.hourly : this._hours?.[EAU.key(day.date)];
    if (!src || src === "loading") return `<section class="zl-hours"><div class="chart-h"><span>Heure par heure</span></div><div class="zl-wait">Lecture…</div></section>`;
    const hours = Array(24).fill(0);
    for (const row of src) {
      if (row.start < start || row.start >= start + EAU.DAY || row.change === null) continue;
      hours[Math.floor((row.start - start) / EAU.HOUR)] += row.change;
    }
    // heure en cours (aujourd'hui) : écart depuis la dernière heure enregistrée
    if (day.today && this._hourNow) hours[new Date().getHours()] += this._hourNow;
    const scale = chartScale(Math.max(...hours), this._config.show_scale !== false, 5);
    const max = scale.top;
    const r = this._config.night_check !== false ? this._nightRange() : null;
    const H = 100, slot = 100 / 24, w = slot * 0.7;
    const bars = hours.map((v, k) => {
      const x = k * slot + (slot - w) / 2;
      const h = (v / max) * H;
      const night = r && k >= r.s && k < r.e ? " night" : "";
      return `<g><title>${k} h - ${k + 1} h : ${fmtL(v)} L</title>${h ? `<rect class="wat${night}" x="${x}" y="${H - h}" width="${w}" height="${h}"/>` : ""}</g>`;
    }).join("");
    const top = hours.reduce((m, v, k) => (v > m.v ? { v, k } : m), { v: 0, k: 0 });
    return `<section class="chart zl-hours${scale.gutter ? " scaled" : ""}">
      <div class="chart-h"><span>Heure par heure${scale.gutter ? " · L" : ""}${top.v ? ` · maximum ${fmtL(top.v)} L de ${top.k} h à ${top.k + 1} h` : ""}</span></div>
      <div class="plot">${scale.gutter}<svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" role="img" aria-label="Consommation d'eau heure par heure">${scale.grid}${bars}</svg></div>
      <div class="zl-hl"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
    </section>`;
  }

  /* ---------------------------------------------------------- en direct */

  /** Compteur : index, débit, fuite, nuit, température et prix. */
  _live(price, san, night) {
    const c = this._config;
    const chip = (label, value, cls = "", title = "") =>
      `<div class="zl-chip ${cls}"${title ? ` title="${esc(title)}"` : ""}><span>${esc(label)}</span><b>${value}</b></div>`;
    const chips = [];
    // index de départ (m³) : un module qui compte depuis 0 à son installation rejoint l'index du compteur
    const off = EAU.num(c.index_offset) || 0;
    const idx = this._current !== null ? this._current / 1000 + off : null;
    if (c.show_index !== false && idx !== null) chips.push(chip("Index", `${fmt(idx, 3)} m³`, "k-wat", c.entity));
    const flow = this._flow();
    const flowSt = this._state(c.flow_entity);
    if (c.show_flow === false) { /* case cachée */ } else if (flow !== null) {
      const micro = flow > 0 && flow < this._flowMin();
      chips.push(chip(micro ? "Micro-débit" : "Débit", fmtFlow(flow), "",
        micro ? `${c.flow_entity} : sous le seuil de ${fmtFlow(this._flowMin())} (bruit du capteur ou goutte-à-goutte)` : c.flow_entity));
    } else if (flowSt && EAU.num(flowSt.state) !== null) chips.push(chip("Débit", `${fmt(EAU.num(flowSt.state), 2)} ${esc(EAU.unit(flowSt))}`, "", c.flow_entity));
    const leakSt = this._state(c.leak_entity);
    const leak = EAU.leakOf(leakSt);
    // état inconnu (détecteur pas encore actif, ou « Inconnu » au démarrage) : pas de pastille
    if (c.show_leak !== false && (leak === "leak" || leak === "dry")) chips.push(chip("Fuite", leak === "leak" ? "Détectée" : "Aucune", leak === "leak" ? "k-alert" : "k-ok", `${c.leak_entity} : ${leakSt.state}`));
    if (c.show_night !== false && night) chips.push(chip(`Nuit ${night.s} h - ${night.e} h`, night.leak ? `${fmtL(night.total)} L en continu` : `${fmtL(night.total)} L`, night.leak ? "k-alert" : "k-ok",
      `Débit continu si chaque heure de la plage dépasse ${fmtL(night.min)} L (heure la plus basse : ${fmtL(night.low)} L)`));
    const t = this._temp();
    if (c.show_temperature !== false && t !== null) chips.push(chip("Température", `${fmt(t, 1)} °C`, t <= this._frost() ? "k-cold" : "", c.temperature_entity));
    const bat = this._battery();
    if (c.show_battery !== false && bat !== null) chips.push(chip("Pile", `${fmt(bat, 0)} %`, bat <= this._batteryLow() ? "k-warn" : "", c.battery_entity));
    if (c.show_price !== false && price) chips.push(chip(san ? "Eau potable" : "Prix", `${fmt(price.value, 4)} ${this._cur}/m³`, "", `Prix ${price.src}`));
    if (c.show_sanitation !== false && san) chips.push(chip("Assainissement", `${fmt(san.value, 4)} ${this._cur}/m³`, "", `Prix ${san.src}`));
    if (c.show_total_price !== false && price && san) chips.push(chip("Total", `${fmt(price.value + san.value, 4)} ${this._cur}/m³`, "", "Eau potable + assainissement"));
    if (c.show_liter_price !== false && (price || san)) chips.push(chip("Prix du litre", `${fmt(((price?.value || 0) + (san?.value || 0)) / 1000, 5)} ${this._cur}`, "", "Prix du m³ ÷ 1 000"));
    if (!chips.length) return "";
    const open = this._isOpen("live");
    const summary = [c.show_index !== false && idx !== null ? `Index ${fmt(idx, 3)} m³` : "", leak === "leak" ? "fuite !" : ""].filter(Boolean).join(" · ");
    return `<section class="zl-meter"><div class="zl-fold${open ? " open" : ""}">
      <button class="zl-fold-h" data-fold="live" aria-expanded="${open}">
        <span class="zl-fold-c" aria-hidden="true">›</span><span>Compteur</span>${open ? "" : `<em>${summary}</em>`}
      </button>
      ${open ? `<div class="zl-row">${chips.join("")}</div>` : ""}
    </div></section>`;
  }

  /* ------------------------------------------------------------- tuiles */

  _tile(label, value, unit, evo, note, evoSuffix = "") {
    const e = EAU.num(evo);
    return `<div class="tile">
      <div class="tile-l">${cap(label)}</div>
      <div class="tile-v">${value}<span>${unit}</span></div>
      ${e !== null ? `<div class="evo ${e > 0 ? "up" : "down"}">${e > 0 ? "+" : ""}${fmt(e, 1)} %${evoSuffix}</div>` : ""}
      ${note ? `<div class="tile-n">${note}</div>` : ""}
    </div>`;
  }

  /** Totaux en m³ (moyenne par jour en litres). */
  _tiles(a) {
    const m3 = (l, digits = 2) => (l === null || l === undefined ? "—" : fmt(l / 1000, digits));
    const now = new Date();
    const yest = new Date(EAU.dayOf(now).getTime() - EAU.DAY);
    const month = (offset, year = 0) =>
      new Date(now.getFullYear() + year, now.getMonth() + offset, 1).toLocaleDateString("fr-FR", { month: "long", year: year ? "numeric" : undefined });
    // projection fin de mois d'après les jours complets (dès 3 jours)
    let proj = null;
    if (a.current_month !== null && yest.getMonth() === now.getMonth() && yest.getDate() >= 3) {
      proj = (a.current_month / yest.getDate()) * new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    }
    const cmLy = a.current_month_last_year;
    const cmEvo = proj !== null && cmLy ? ((proj - cmLy) / cmLy) * 100 : null;
    const cmNote = [proj !== null ? `Projection : ${m3(proj)} m³` : "", cmLy !== null ? `${cap(month(0, -1))} : ${m3(cmLy)} m³` : ""].filter(Boolean).join("<br>");
    const curMonth = this._tile(`${month(0)} en cours`, m3(a.current_month), "m³", cmEvo, cmNote || "jusqu'à hier", cmEvo !== null ? " sur projection" : "");
    const lastMonth = this._tile(month(-1), m3(a.last_month), "m³", a.monthly_evolution, a.last_month_last_year !== null ? `${cap(month(-1, -1))} : ${m3(a.last_month_last_year)} m³` : "");
    const year = this._tile(`Année ${now.getFullYear()}`, m3(a.current_year, 1), "m³", a.yearly_evolution, a.current_year_last_year !== null ? `À date en ${now.getFullYear() - 1} : ${m3(a.current_year_last_year, 1)} m³` : "");
    const avg = this._tile("Moyenne par jour", fmtL(a.avg30), "L", null, a.avg30_days ? `sur les ${a.avg30_days} derniers jours` : "");
    let week = "";
    if (this._config.show_week) {
      const short = (d) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
      const mon = a.week_monday, from = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 7), to = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 1);
      const wEvo = a.current_week_done !== null && a.last_week_same ? ((a.current_week_done - a.last_week_same) / a.last_week_same) * 100 : null;
      const wNote = a.current_week_done === null ? "aujourd'hui, en cours"
        : wEvo !== null ? `Jusqu'à hier : ${m3(a.current_week_done)} m³<br>Semaine dernière : ${m3(a.last_week_same)} m³` : "aujourd'hui compris";
      week = this._tile("Semaine en cours", m3(a.current_week), "m³", wEvo, wNote, wEvo !== null ? " jusqu'à hier" : "")
        + this._tile("Semaine dernière", m3(a.last_week), "m³", null, `Du ${short(from)} au ${short(to)}`);
    }
    if (week && this._config.tiles_horizontal) return `<section class="tiles six h3">${week}${curMonth}${lastMonth}${year}${avg}</section>`;
    return `<section class="tiles${week ? " six" : ""}">${week}${curMonth}${lastMonth}${year}${avg}</section>`;
  }

  /* ---------------------------------------------------------- graphique */

  /** opts : head (titre à la place du choix de durée), index (rang du jour dans tout l'historique), months (une barre par mois). */
  _chart(days, opts = {}) {
    const idx = opts.index || ((_d, i) => i);
    const chrono = days.map((d, i) => ({ ...d, i: opts.months ? -1 : idx(d, i) })).reverse();
    const n = chrono.length;
    const scale = chartScale(Math.max(0, ...chrono.map((d) => d.l || 0)), this._config.show_scale !== false, 10);
    const max = scale.top;
    const H = 100, slot = 100 / n, w = slot * 0.62;
    const bars = chrono.map((d, k) => {
      const x = k * slot + (slot - w) / 2;
      const sel = !this._span && d.i === this._selected ? `<rect class="sel" x="${k * slot}" y="0" width="${slot}" height="${H}"/>` : "";
      const h = d.l ? (d.l / max) * H : 0;
      const body = h ? `<rect class="wat" x="${x}" y="${H - h}" width="${w}" height="${h}"><title>${fmtL(d.l)} L${d.cost !== null && d.cost !== undefined ? ` · ${this._money(d.cost)}` : ""}${d.today ? " (en cours)" : ""}</title></rect>` : "";
      const hit = opts.months ? `data-mo="${d.date.getFullYear()}-${d.date.getMonth() + 1}"` : `data-i="${d.i}"`;
      return `${sel}${body}<rect class="hit" ${hit} x="${k * slot}" y="0" width="${slot}" height="${H}"/>`;
    }).join("");
    const labels = chrono.map((d) => {
      if (opts.months) {
        const mn = d.date.toLocaleDateString("fr-FR", { month: "short" }).replace(".", "");
        return `<button class="day" data-mo="${d.date.getFullYear()}-${d.date.getMonth() + 1}"><span>${mn}</span><b>${String(d.date.getFullYear()).slice(2)}</b></button>`;
      }
      const name = d.date.toLocaleDateString("fr-FR", { weekday: n > 14 ? "narrow" : "short" }).replace(".", "");
      return `<button class="day ${!this._span && d.i === this._selected ? "on" : ""}" data-i="${d.i}"><span>${name}</span><b>${d.date.getDate()}</b></button>`;
    }).join("");
    const totals = this._config.chart_totals === false ? "" : `<style>@container (min-width: ${n * 26}px) { .plot .tot { display: block; } }</style>`
      + chrono.map((d, k) => ((d.l || 0) > 0
        ? `<span class="tot" style="left:${(k + 0.5) * slot}%;top:${100 - ((d.l || 0) / max) * 100}%">${fmt(d.l, 0)}</span>` : "")).join("");
    return `<section class="chart${scale.gutter ? " scaled" : ""}">
      <div class="chart-h"><span class="zl-range-w">${opts.head ? esc(opts.head) : this._rangePicker(n)}${scale.gutter ? " · L" : ""}</span>
        <span class="legend"><i class="k-wat"></i>Eau</span></div>
      <div class="plot${totals ? " tp" : ""}">${scale.gutter}<svg viewBox="0 0 100 ${H}" preserveAspectRatio="none" role="img" aria-label="Consommation d'eau des ${n} derniers jours">${scale.grid}${bars}</svg>${totals}</div>
      <div class="days" style="grid-template-columns:repeat(${n},1fr)">${labels}</div>
    </section>`;
  }

  /* --------------------------------------------------------- sections */

  _fold(key, title, summary, html) {
    const open = this._isOpen(key);
    return `<div class="zl-fold zl-fold-w${open ? " open" : ""}">
      <button class="zl-fold-h" data-fold="${key}" aria-expanded="${open}">
        <span class="zl-fold-c" aria-hidden="true">›</span><span>${esc(title)}</span>${open ? "" : `<em>${summary}</em>`}
      </button>
    </div>${open ? html : ""}`;
  }

  /** Durée de l'historique : 7, 14 ou 31 jours, au choix sur la carte. Le choix est retenu par le navigateur
   *  tant que la durée réglée dans l'éditeur (days) ne change pas ; la changer dans l'éditeur reprend la main. */
  _viewDays() {
    const cfg = Number(this._config.days) || 14;
    if (this._range === undefined) {
      try { this._range = JSON.parse(localStorage.getItem("eau-card:jours") || "null"); } catch (e) { this._range = null; }
    }
    return this._range && this._range.cfg === cfg && [7, 14, 31].includes(this._range.v) ? this._range.v : cfg;
  }

  _rangePicker(n) {
    const v = this._viewDays();
    return `<span class="zl-range" role="group" aria-label="Durée de l'historique">${[7, 14, 31].map((d) =>
      `<button type="button" data-days="${d}" class="${d === v ? "on" : ""}" aria-pressed="${d === v}" title="${d} derniers jours">${d} j</button>`).join("")}</span>${
      n < v ? `<em class="zl-range-n">${n} jours connus</em>` : ""}`;
  }

  _isOpen(key) {
    if (this._folds === undefined) {
      try { this._folds = JSON.parse(localStorage.getItem("eau-card:sections") || "{}") || {}; } catch (e) { this._folds = {}; }
    }
    const cfg = this._config[`${key}_open`] !== false;
    const saved = this._folds[key];
    if (saved && typeof saved === "object" && saved.cfg === cfg) return !!saved.open;
    return cfg;
  }

  /* ---------------------------------------------------- avertissements */

  /** Réglages incohérents : compteur sans statistiques ou qui est un débit, unité inattendue, prix ou abonnement
   *  hors des ordres de grandeur, entités de débit, de fuite ou de température qui ne conviennent pas. */
  _warnings() {
    const c = this._config;
    const st = this._state(c.entity);
    const sc = st?.attributes?.state_class;
    const unit = EAU.unit(st);
    const m = this._meter();
    const forced = ["l", "m3", "pulses"].includes(c.meter);
    const bits = [];
    if (m.natural === "flow" && !forced) {
      bits.push(`<b>${esc(c.entity)}</b> est un débit (${esc(unit)}), pas un compteur cumulé : choisissez comme compteur la consommation cumulée (en L ou en m³), et mettez ce capteur dans <b>Débit instantané</b>.`);
    } else if (sc !== "total_increasing" && sc !== "total") {
      bits.push(`Le compteur n'a pas de classe d'état <code>total_increasing</code> : Home Assistant ne garde pas ses statistiques, l'historique restera vide.`);
    }
    if (m.natural === "raw" && !forced) {
      bits.push(`Compteur sans unité : il est lu comme des <b>impulsions de ${fmt(this._pulse(), this._pulse() < 1 ? 2 : 0)} L</b>. Réglez <b>Nature du compteur</b> sur « Impulsions » et le <b>volume d'une impulsion</b> (indiqué sur le compteur, souvent 1 L ou 10 L) pour confirmer.`);
    }
    if (m.natural === "other" && !forced) {
      bits.push(`Unité « ${esc(unit)} » inattendue pour un compteur d'eau : la valeur est lue comme des litres. Si ce n'est pas le cas, réglez <b>Nature du compteur</b> (L, m³ ou impulsions).`);
    }
    if (m.kind !== "raw" && EAU.num(c.pulse_volume) !== null && EAU.num(c.pulse_volume) !== EAU_DEFAULTS.pulse_volume) {
      bits.push(`Volume d'une impulsion ignoré : le compteur est en ${m.kind === "m3" ? "m³" : "litres"}, pas en impulsions.`);
    }
    const flowSt = this._state(c.flow_entity);
    if (c.flow_entity && !flowSt) bits.push(`Débit instantané introuvable : <code>${esc(c.flow_entity)}</code>.`);
    else if (flowSt && EAU.num(flowSt.state) !== null && this._flow() === null) {
      bits.push(`Unité du débit « ${esc(EAU.unit(flowSt))} » non reconnue (attendu : L/min, L/h ou m³/h) : la pastille « Eau en cours » suit les changements du compteur.`);
    }
    if (c.leak_entity && !this._state(c.leak_entity)) bits.push(`Entité de fuite introuvable : <code>${esc(c.leak_entity)}</code>.`);
    if (c.temperature_entity && !this._state(c.temperature_entity)) bits.push(`Température introuvable : <code>${esc(c.temperature_entity)}</code>.`);
    const batSt = this._state(c.battery_entity);
    if (c.battery_entity && !batSt) bits.push(`Pile introuvable : <code>${esc(c.battery_entity)}</code>.`);
    else if (batSt && EAU.num(batSt.state) !== null && EAU.unit(batSt) && EAU.unit(batSt) !== "%") {
      bits.push(`La pile <code>${esc(c.battery_entity)}</code> est en « ${esc(EAU.unit(batSt))} » : la carte attend un pourcentage (%).`);
    }
    if (c.night_check !== false && !this._nightRange()) bits.push("Surveillance de nuit ignorée : l'heure de début doit être avant l'heure de fin (par exemple de 1 h à 5 h).");
    // ordres de grandeur en euros : sans objet dans une autre monnaie
    if (c.show_cost && currencyOf(c) === "€") {
      for (const [p, name] of [[this._priceInfo, "de l'eau"], [this._sanInfo, "de l'assainissement"]]) {
        if (!p) continue;
        if (p.value < 0.1) bits.push(`Prix ${name} de ${fmt(p.value, 5)} €/m³ très bas : est-ce un prix au litre ? Le m³ coûte en général 1 à 4 € (× 1 000 pour passer du litre au m³).`);
        else if (p.value > 20) bits.push(`Prix ${name} de ${fmt(p.value, 2)} €/m³ très élevé : le m³ coûte en général 1 à 4 €. Vérifiez l'unité.`);
      }
      if (this._subscription !== null && this._subscription > 60) {
        bits.push(`Abonnement de ${this._money(this._subscription)} par mois : est-ce un montant annuel ou semestriel ? La carte attend un montant <b>mensuel</b> (annuel ÷ 12).`);
      }
    }
    return bits.length ? `<div class="eau-warn">${bits.join("<br>")}</div>` : "";
  }

  _footer(price, san) {
    const bits = ["Compteur d'eau en direct (statistiques Home Assistant)"];
    if (this._config.show_cost) {
      const abo = this._subscription ? `abonnement compris (${this._money(this._subscription)}/mois)` : "hors abonnement";
      if (price || san) {
        const parts = [price ? `eau ${fmt(price.value, 4)} ${this._cur}/m³ ${price.src}` : "", san ? `assainissement ${fmt(san.value, 4)} ${this._cur}/m³` : ""].filter(Boolean).join(", ");
        bits.push(`coûts estimés ${abo}, ${parts}`);
      } else bits.push("prix du m³ introuvable, coûts masqués");
    }
    return `<footer>${bits.join(", ")}.</footer>`;
  }
}

/** Couleur des barres et taille du texte, posées sur ha-card. */
const eauStyle = (c) => {
  const vars = [];
  const col = cssColor(c.water_color);
  if (col) vars.push(`--eau-color: ${col};`);
  const fs = Number(c.font_size);
  if (Number.isFinite(fs) && fs >= 50 && fs <= 200 && fs !== 100) vars.push(`--fs: ${fs / 100};`);
  return vars.length ? ` style="${esc(vars.join(" "))}"` : "";
};

/* --------------------------------------------------------------- éditeur */

const PRICE_DOMAINS = ["input_number", "sensor", "number"];

const EAU_FIELDS = [
  { name: "entity", required: true, selector: { entity: { domain: "sensor" } } },
  { name: "title", selector: { text: {} } },
  { name: "meter", selector: { select: { mode: "dropdown", options: [
    { value: "auto", label: "Automatique (d'après l'unité du capteur)" },
    { value: "l", label: "Litres" },
    { value: "m3", label: "m³" },
    { value: "pulses", label: "Impulsions (compteur sans unité)" },
  ] } } },
  { name: "pulse_volume", selector: { number: { min: 0.01, max: 1000, step: 0.01, mode: "box", unit_of_measurement: "L" } } },
  { name: "index_offset", selector: { number: { min: 0, max: 999999, step: 0.001, mode: "box", unit_of_measurement: "m³" } } },
  { name: "flow_entity", selector: { entity: { domain: "sensor" } } },
  { name: "flow_min", selector: { number: { min: 0, max: 5, step: 0.01, mode: "box", unit_of_measurement: "L/min" } } },
  { name: "live_minutes", selector: { number: { min: 1, max: 60, step: 1, mode: "box", unit_of_measurement: "min" } } },
  { name: "leak_entity", selector: { entity: { domain: ["binary_sensor", "sensor"] } } },
  { name: "night_check", selector: { boolean: {} } },
  { name: "night_start", selector: { number: { min: 0, max: 23, step: 1, mode: "box", unit_of_measurement: "h" } } },
  { name: "night_end", selector: { number: { min: 1, max: 24, step: 1, mode: "box", unit_of_measurement: "h" } } },
  { name: "night_min", selector: { number: { min: 0.1, max: 100, step: 0.1, mode: "box", unit_of_measurement: "L/h" } } },
  { name: "temperature_entity", selector: { entity: { domain: "sensor" } } },
  { name: "frost_temperature", selector: { number: { min: -10, max: 10, step: 0.5, mode: "box", unit_of_measurement: "°C" } } },
  { name: "battery_entity", selector: { entity: { domain: "sensor" } } },
  { name: "battery_low", selector: { number: { min: 1, max: 99, step: 1, mode: "box", unit_of_measurement: "%" } } },
  { name: "show_cost", selector: { boolean: {} } },
  { name: "currency", selector: { text: {} } },
  { name: "price", selector: { number: { min: 0, max: 20, step: 0.0001, mode: "box", unit_of_measurement: "€/m³" } } },
  { name: "price_entity", selector: { entity: { domain: PRICE_DOMAINS } } },
  { name: "sanitation_price", selector: { number: { min: 0, max: 20, step: 0.0001, mode: "box", unit_of_measurement: "€/m³" } } },
  { name: "sanitation_price_entity", selector: { entity: { domain: PRICE_DOMAINS } } },
  { name: "energy_prices", selector: { boolean: {} } },
  { name: "subscription_price", selector: { number: { min: 0, max: 200, step: 0.01, mode: "box", unit_of_measurement: "€/mois" } } },
  { name: "days", selector: { select: { mode: "dropdown", options: [
    { value: "7", label: "7 jours" },
    { value: "14", label: "14 jours" },
    { value: "31", label: "31 jours" },
  ] } } },
  { name: "show_subtitle", selector: { boolean: {} } },
  { name: "subtitle", selector: { text: {} } },
  { name: "show_status", selector: { boolean: {} } },
  { name: "show_index", selector: { boolean: {} } },
  { name: "show_flow", selector: { boolean: {} } },
  { name: "show_leak", selector: { boolean: {} } },
  { name: "show_night", selector: { boolean: {} } },
  { name: "show_temperature", selector: { boolean: {} } },
  { name: "show_battery", selector: { boolean: {} } },
  { name: "show_price", selector: { boolean: {} } },
  { name: "show_sanitation", selector: { boolean: {} } },
  { name: "show_total_price", selector: { boolean: {} } },
  { name: "show_liter_price", selector: { boolean: {} } },
  { name: "show_details", selector: { boolean: {} } },
  { name: "show_period_picker", selector: { boolean: {} } },
  { name: "show_scale", selector: { boolean: {} } },
  { name: "show_live", selector: { boolean: {} } },
  { name: "live_open", selector: { boolean: {} } },
  { name: "show_totals", selector: { boolean: {} } },
  { name: "totals_open", selector: { boolean: {} } },
  { name: "show_chart", selector: { boolean: {} } },
  { name: "chart_totals", selector: { boolean: {} } },
  { name: "chart_open", selector: { boolean: {} } },
  { name: "show_week", selector: { boolean: {} } },
  { name: "tiles_horizontal", selector: { boolean: {} } },
  { name: "theme", selector: { select: { mode: "dropdown", options: [
    { value: "v2", label: "Style MyElectricalData (bleu nuit)" },
    { value: "auto", label: "Style MyElectricalData, clair ou sombre selon Home Assistant" },
    { value: "ha", label: "Thème Home Assistant (clair ou sombre)" },
  ] } } },
  { name: "font_size", selector: { number: { min: 70, max: 150, step: 5, mode: "slider", unit_of_measurement: "%" } } },
];

/** Éditeur rangé dans l'ordre de la carte, par blocs dépliables. */
const EAU_SCHEMA = [
  ["Compteur d'eau et capteurs", ["entity", "meter", "pulse_volume", "index_offset", "flow_entity", "flow_min", "leak_entity", "temperature_entity", "battery_entity"], true],
  ["Apparence", ["theme", "font_size"]],
  ["En-tête : titre, sous-titre et état", ["title", "show_subtitle", "subtitle", "show_status", "live_minutes"]],
  ["Alertes : fuite, gel et pile", ["night_check", "night_start", "night_end", "night_min", "frost_temperature", "battery_low"]],
  ["Jour affiché et heure par heure", ["show_period_picker", "show_scale", "show_details"]],
  ["Coûts et prix", ["show_cost", "currency", "price", "price_entity", "sanitation_price", "sanitation_price_entity", "energy_prices", "subscription_price"]],
  ["Compteur", ["show_live", "live_open", "show_index", "show_flow", "show_leak", "show_night", "show_temperature", "show_battery", "show_price", "show_sanitation", "show_total_price", "show_liter_price"]],
  ["Semaine, mois et année", ["show_totals", "totals_open", "show_week", "tiles_horizontal"]],
  ["Historique", ["show_chart", "chart_open", "days", "chart_totals"]],
].map(([title, names, expanded]) => ({
  type: "expandable", name: "", flatten: true, title, expanded: !!expanded,
  schema: names.map((n) => EAU_FIELDS.find((f) => f.name === n)).filter(Boolean),
}));

/** Même formulaire dans une autre monnaie : symbole dans les champs de prix, sans le plafond pensé pour l'euro. */
const eauSchemaFor = (config) => {
  const cur = currencyOf(config);
  if (cur === "€") return EAU_SCHEMA;
  return EAU_SCHEMA.map((block) => ({ ...block, schema: block.schema.map((f) => {
    const n = f.selector?.number;
    return n?.unit_of_measurement?.startsWith("€/")
      ? { ...f, selector: { number: { ...n, max: 1000000, unit_of_measurement: n.unit_of_measurement.replace("€", () => cur) } } }
      : f;
  }) }));
};

const EAU_LABELS = {
  entity: "Compteur d'eau cumulé (L ou m³, classe d'état total_increasing ; pas le débit en L/min)",
  title: "Titre",
  meter: "Nature du compteur",
  pulse_volume: "Volume d'une impulsion en litres, pour un compteur en impulsions (souvent 1 L ou 10 L)",
  index_offset: "Index de départ, en m³, ajouté à l'index affiché (un module compte souvent depuis 0 à son installation)",
  flow_entity: "Débit instantané (facultatif : L/min, L/h ou m³/h ; allume « Eau en cours »)",
  flow_min: "« Eau en cours » à partir d'un débit de … L/min (en dessous : micro-débit, souvent le bruit du capteur)",
  live_minutes: "Sans débit : « Eau en cours » si le compteur a bougé depuis moins de … minutes",
  leak_entity: "Détecteur de fuite (facultatif : capteur binaire, nombre de fuites ou état texte)",
  night_check: "Surveiller la nuit : alerte si l'eau coule chaque heure de la plage (fuite possible)",
  night_start: "Début de la plage de nuit",
  night_end: "Fin de la plage de nuit",
  night_min: "Débit continu à partir de … litres par heure",
  temperature_entity: "Température ambiante (facultatif : alerte de gel)",
  frost_temperature: "Alerte de gel à partir de … °C",
  battery_entity: "Pile du capteur, en % (facultatif : alerte de pile faible)",
  battery_low: "Alerte de pile faible à partir de … %",
  show_cost: "Afficher les coûts estimés",
  currency: "Symbole de la monnaie (€ par défaut ; 5 caractères au plus : CHF, $, £… ; le symbole seulement, les montants ne sont pas convertis)",
  price: "Prix du m³ d'eau potable TTC (facultatif : passe avant l'entité et le tableau Énergie)",
  price_entity: "…ou entité du prix (input_number au m³, ou au litre si son unité le dit, par exemple €/L)",
  sanitation_price: "Prix du m³ d'assainissement TTC (facultatif, ajouté au coût et détaillé à part)",
  sanitation_price_entity: "…ou entité du prix de l'assainissement",
  energy_prices: "Sinon, prendre le prix de l'eau réglé dans le tableau Énergie",
  subscription_price: "Abonnement mensuel TTC (facultatif : ajouté au coût, au prorata ; annuel ÷ 12)",
  days: "Historique affiché",
  show_subtitle: "Sous-titre sous le titre de la carte",
  subtitle: "Texte du sous-titre (vide : nom du compteur)",
  show_status: "État « Eau en cours », « Micro-débit » ou « À l'arrêt » à droite",
  show_index: "Index (m³)",
  show_flow: "Débit",
  show_leak: "État de la fuite (la case seulement : l'alerte reste)",
  show_night: "Bilan de la nuit (la case seulement : l'alerte reste)",
  show_temperature: "Température (la case seulement : l'alerte de gel reste)",
  show_battery: "Pile du capteur (la case seulement : l'alerte reste)",
  show_price: "Prix du m³ d'eau potable",
  show_sanitation: "Prix du m³ d'assainissement",
  show_total_price: "Prix total du m³ (eau potable et assainissement)",
  show_liter_price: "Prix du litre",
  show_details: "Afficher le détail du jour (eau, assainissement, abonnement, total)",
  show_period_picker: "Afficher le calendrier pour choisir un jour ou une période (semaine, mois, année, du … au …) : total et coût de la période",
  show_scale: "Afficher l'échelle des graphiques (valeurs à gauche et lignes horizontales)",
  show_live: "Afficher la section « Compteur » (index, débit, fuite, température, prix)",
  live_open: "Section « Compteur » ouverte au départ (rabattable d'un clic sur la carte)",
  show_totals: "Afficher la section « Semaine, mois et année »",
  totals_open: "Section « Semaine, mois et année » ouverte au départ",
  show_chart: "Afficher la section « Historique » (graphique des derniers jours)",
  chart_open: "Section « Historique » ouverte au départ",
  chart_totals: "Afficher le total au-dessus des barres quand elles sont assez larges (7 jours sur un téléphone)",
  show_week: "Afficher la semaine en cours et la semaine dernière",
  tiles_horizontal: "Cases en 3 colonnes (avec la semaine)",
  theme: "Couleurs de la carte",
  font_size: "Taille de la police (100 % = taille d'origine)",
};

const EAU_COLORS = [{ key: "water_color", label: "Couleur des barres", def: "#3aa7ff" }];

const EauCardEditor = makeEditor(EAU_SCHEMA, EAU_LABELS, EAU_DEFAULTS, EAU_COLORS, eauSchemaFor);

/* ---------------------------------------------------------- enregistrement */

if (typeof customElements !== "undefined") {
  const define = (name, cls) => { if (!customElements.get(name)) customElements.define(name, cls); };
  define("eau-card", EauCard);
  define("eau-card-editor", EauCardEditor);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === "eau-card")) {
    window.customCards.push({
      type: "eau-card",
      name: "Carte Eau",
      description: "Consommation d'eau en direct (Aquaro, compteur d'impulsions…) d'après les statistiques Home Assistant : jour, heure par heure, mois, année, coût au m³, débit, fuite et gel.",
      preview: false,
    });
  }
  console.info(`%c EAU-CARD %c ${CARD_VERSION} © Marlboro62 `, "background:#3aa7ff;color:#1a2434;font-weight:700", "background:#1d93e3;color:#fff");
}

})();
