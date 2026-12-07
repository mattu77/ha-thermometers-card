/*
 * Thermometers card for Home Assistant.
 * Up to five temperature sensors, each drawn as a thermometer coloured by its
 * temperature, with the last 24 hours' range next to the tube and detail tiles below.
 *
 *   type: custom:thermometers-card
 *   title: Temperatures       # optional
 *   scale: 1.1                # optional size factor (default 1.1)
 *   details: true             # optional, false hides the detail tiles
 *   language: en              # optional: en or pl (default: Home Assistant's language)
 *   min: -20                  # optional scale for all thermometers (default: fitted to the values)
 *   max: 40
 *   sensors:                  # one to five
 *     - sensor.living_room_temperature
 *     - entity: sensor.outdoor_temperature
 *       name: Outside         # optional, default: the entity's name
 *       min: -20              # optional scale of this thermometer
 *       max: 40
 *       warn_low: 0           # optional limits: outside them the card shows a warning
 *       warn_high: 30
 *       humidity: sensor.outdoor_humidity   # optional
 *       color: "#03a9f4"      # optional fixed colour instead of the temperature colour
 *
 * Part of ha-thermometers-card, GPL-3.0.
 */
const MAX_SENSORS = 5;
const HISTORY_REFRESH_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const STEADY = 0.2; // a change smaller than this (in 1 h) counts as steady
const BAD_STATES = new Set(["unavailable", "unknown", "none", ""]);
const COLORS = {
  bad: "var(--error-color, #db4437)",
  ok: "var(--success-color, #43a047)",
  idle: "var(--disabled-text-color, #9e9e9e)",
};
// temperature (°C) -> colour; colours in between are interpolated
const TEMP_STOPS = [
  [-15, [126, 87, 194]], // purple
  [0, [3, 155, 229]], // blue
  [10, [0, 188, 212]], // cyan
  [18, [67, 160, 71]], // green
  [21, [139, 195, 74]], // light green
  [24, [255, 193, 7]], // amber
  [27, [255, 152, 0]], // orange
  [31, [255, 87, 34]], // deep orange
  [40, [219, 68, 55]], // red
];

const I18N = {
  en: {
    title: "Temperatures", now: "Now", min24: "Min 24 h", max24: "Max 24 h", avg24: "Average 24 h",
    change1h: "Change in 1 h", humidity: "Humidity", limits: "Limits", updated: "Updated",
    ok: "All within limits", too_warm: "too warm", too_cold: "too cold", unavailable: "unavailable", steady: "steady",
    range24: "last 24 h", missing: "No sensors configured. Add a <code>sensors:</code> list to the card.",
  },
  pl: {
    title: "Temperatury", now: "Teraz", min24: "Min 24 h", max24: "Maks 24 h", avg24: "Średnia 24 h",
    change1h: "Zmiana w 1 h", humidity: "Wilgotność", limits: "Limity", updated: "Aktualizacja",
    ok: "Wszystko w normie", too_warm: "za ciepło", too_cold: "za zimno", unavailable: "niedostępny", steady: "bez zmian",
    range24: "ostatnie 24 h", missing: "Nie skonfigurowano czujników. Dodaj listę <code>sensors:</code> w karcie.",
  },
};

const esc = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fix = (v, d) => Number(v).toFixed(d);
const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const hhmm = (t) => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function tempColor(celsius) {
  if (celsius <= TEMP_STOPS[0][0]) return `rgb(${TEMP_STOPS[0][1].join(",")})`;
  for (let i = 1; i < TEMP_STOPS.length; i++) {
    const [t1, c1] = TEMP_STOPS[i];
    if (celsius <= t1) {
      const [t0, c0] = TEMP_STOPS[i - 1];
      const f = (celsius - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(",")})`;
    }
  }
  return `rgb(${TEMP_STOPS[TEMP_STOPS.length - 1][1].join(",")})`;
}

// a "nice" tick step that gives about 4-7 ticks over the span
function tickStep(span) {
  for (const s of [1, 2, 2.5, 5, 10, 20, 25, 50, 100]) if (span / s <= 7) return s;
  return 200;
}

// `min_width` / `max_width` card options: a number of pixels or any CSS length (e.g. "60%").
function applyWidths(card, min, max) {
  const css = (value) => (value === undefined || value === null || value === "" ? "" : /^[0-9.]+$/.test(String(value)) ? `${value}px` : String(value));
  for (const [name, attr, value] of [["--minw", "data-minw", css(min)], ["--maxw", "data-maxw", css(max)]]) {
    if (value) {
      card.style.setProperty(name, value);
      card.setAttribute(attr, "");
    } else {
      card.style.removeProperty(name);
      card.removeAttribute(attr);
    }
  }
}

const STYLE = `
  :host { display: block; }
  ha-card { font-size: calc(100% * var(--k)); padding: calc(16px * var(--k)); }
  :host([data-minw]) ha-card { overflow-x: auto; }
  :host([data-maxw]) ha-card { box-sizing: border-box; max-width: var(--maxw); margin-left: auto; margin-right: auto; }
  .inner { min-width: var(--minw, 0); }
  .head { display: flex; align-items: center; gap: calc(8px * var(--k)); flex-wrap: wrap; margin-bottom: calc(8px * var(--k)); }
  .title { font-size: 1.25em; font-weight: 500; flex: 1 1 auto; min-width: 0; }
  .chip { display: inline-flex; align-items: center; gap: calc(4px * var(--k)); padding: 2px calc(10px * var(--k));
          border-radius: 999px; font-size: 0.85em; line-height: 1.8; white-space: nowrap;
          background: var(--secondary-background-color); color: var(--primary-text-color); }
  .chip ha-icon { --mdc-icon-size: calc(16px * var(--k)); }
  .chip.alarm { color: #fff; font-weight: 500; background: ${COLORS.bad}; }
  .chip[hidden] { display: none; }

  .therms { display: flex; justify-content: space-around; align-items: flex-start; gap: calc(4px * var(--k));
            max-width: calc(680px * var(--k)); margin: calc(4px * var(--k)) auto calc(8px * var(--k)); }
  .therm { flex: 1 1 0; min-width: 0; max-width: calc(140px * var(--k)); display: flex; flex-direction: column;
           align-items: center; cursor: pointer; --c: ${COLORS.idle}; }
  .therm .v { font-size: 1.25em; font-weight: 600; white-space: nowrap; line-height: 1.2; }
  .therm .v small { font-size: 0.6em; font-weight: 400; color: var(--secondary-text-color); margin-left: 1px; }
  .therm .v.bad { color: ${COLORS.bad}; }
  .therm .h { font-size: 0.75em; color: var(--secondary-text-color); white-space: nowrap; min-height: 1.3em; }
  .therm .h ha-icon { --mdc-icon-size: calc(13px * var(--k)); vertical-align: -2px; }
  .body { position: relative; width: calc(78px * var(--k)); height: calc(196px * var(--k)); margin: calc(4px * var(--k)) 0; }
  /* the glass: tube and bulb, outlined in the temperature colour */
  .tube { position: absolute; left: 50%; transform: translateX(-50%); top: 0; width: calc(22px * var(--k));
          height: calc(160px * var(--k)); box-sizing: border-box; border: calc(3px * var(--k)) solid var(--c);
          border-bottom: none; border-radius: calc(11px * var(--k)) calc(11px * var(--k)) 0 0;
          background: var(--card-background-color, var(--ha-card-background, #fff)); transition: border-color 0.6s; }
  .col { position: absolute; left: calc(3px * var(--k)); right: calc(3px * var(--k)); top: calc(3px * var(--k)); bottom: 0; }
  .fill { position: absolute; left: 0; right: 0; bottom: 0; height: 0; background: var(--c);
          border-radius: calc(5px * var(--k)) calc(5px * var(--k)) 0 0; transition: height 0.8s ease, background 0.6s; }
  .bulb { position: absolute; left: 50%; transform: translateX(-50%); bottom: 0; width: calc(40px * var(--k));
          height: calc(40px * var(--k)); box-sizing: border-box; border-radius: 50%; border: calc(3px * var(--k)) solid var(--c);
          background: var(--c); box-shadow: inset 0 0 0 calc(3px * var(--k)) var(--card-background-color, var(--ha-card-background, #fff));
          transition: background 0.6s, border-color 0.6s; }
  /* joins the tube's liquid to the bulb's */
  .neck { position: absolute; left: 50%; transform: translateX(-50%); bottom: calc(30px * var(--k)); width: calc(16px * var(--k));
          height: calc(12px * var(--k)); background: var(--c); transition: background 0.6s; }
  .neck::before, .neck::after { content: ""; position: absolute; bottom: 0; width: calc(3px * var(--k)); height: 100%; background: var(--c); }
  .neck::before { left: calc(-3px * var(--k)); } .neck::after { right: calc(-3px * var(--k)); }
  .therm.off .fill, .therm.off .neck { opacity: 0; }
  .therm.off .bulb { background: transparent; }
  /* scale on the left of the tube */
  .scale { position: absolute; top: calc(3px * var(--k)); height: calc(157px * var(--k)); right: calc(50% + 14px * var(--k)); width: calc(28px * var(--k)); }
  .tick { position: absolute; right: 0; transform: translateY(50%); display: flex; align-items: center; gap: calc(2px * var(--k));
          font-size: 0.62em; color: var(--secondary-text-color); white-space: nowrap; line-height: 1; }
  .tick::after { content: ""; display: block; width: calc(5px * var(--k)); height: 1px; background: var(--divider-color); }
  .tick.minor::after { width: calc(3px * var(--k)); }
  /* last 24 h range on the right of the tube */
  .range { position: absolute; left: calc(50% + 15px * var(--k)); width: calc(4px * var(--k)); border-radius: 2px;
           background: var(--c); opacity: 0.45; transition: bottom 0.8s, height 0.8s; }
  .range[hidden], .limit[hidden] { display: none; }
  .limit { position: absolute; left: calc(50% - 15px * var(--k)); width: calc(30px * var(--k)); height: 0;
           border-top: 2px dashed ${COLORS.bad}; opacity: 0.8; }
  .limit.low { border-top-color: var(--info-color, #039be5); }
  /* names wrap onto a second line on narrow cards, then are shortened */
  .therm .n { font-size: 0.85em; font-weight: 500; text-align: center; max-width: 100%; overflow: hidden; line-height: 1.2;
              display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .therm .tr { font-size: 0.75em; color: var(--secondary-text-color); white-space: nowrap; }
  .therm .tr ha-icon { --mdc-icon-size: calc(14px * var(--k)); vertical-align: -3px; }

  .tiles { margin-top: calc(14px * var(--k)); display: grid; gap: calc(8px * var(--k));
           grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); }
  .tile { border: 1px solid var(--divider-color); border-left: calc(4px * var(--k)) solid var(--c); border-radius: calc(8px * var(--k));
          padding: calc(8px * var(--k)) calc(10px * var(--k)); transition: border-color 0.6s; }
  .tile h4 { margin: 0 0 calc(4px * var(--k)); font-size: 1em; font-weight: 600; display: flex; align-items: center; gap: calc(6px * var(--k));
             min-width: 0; }
  .tile h4 span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tile h4 ha-icon { --mdc-icon-size: calc(18px * var(--k)); color: var(--c); flex: none; }
  .row { display: flex; justify-content: space-between; gap: calc(10px * var(--k)); font-size: 0.88em; padding: 1px 0; }
  .row[hidden] { display: none; }
  .row .k { color: var(--secondary-text-color); white-space: nowrap; flex: none; }
  .row .val { font-weight: 500; text-align: right; white-space: nowrap; flex: 1 1 auto; min-width: 0;
              overflow: hidden; text-overflow: ellipsis; }
  .row .bad { color: ${COLORS.bad}; }
  .missing { padding: calc(8px * var(--k)); color: var(--secondary-text-color); }
`;

// detail rows: [label key, fn(card, i) -> text | {text, bad} | null]; null hides the row
const ROWS = [
  ["now", (c, i) => {
    const s = c.reading(i);
    if (s.value === null) return { text: c.t("unavailable"), bad: true };
    return { text: c.tfmt(s.value, s.unit), bad: c.outside(i) !== null };
  }],
  ["min24", (c, i) => { const h = c.stats(i); return h && h.min !== null ? `${c.tfmt(h.min, c.reading(i).unit)} · ${hhmm(h.minT)}` : null; }],
  ["max24", (c, i) => { const h = c.stats(i); return h && h.max !== null ? `${c.tfmt(h.max, c.reading(i).unit)} · ${hhmm(h.maxT)}` : null; }],
  ["avg24", (c, i) => { const h = c.stats(i); return h && h.avg !== null ? c.tfmt(h.avg, c.reading(i).unit) : null; }],
  ["change1h", (c, i) => { const d = c.change(i); return d === null ? null : `${d > 0 ? "+" : ""}${fix(d, 1)} ${c.reading(i).unit}`; }],
  ["humidity", (c, i) => { const h = c.humidity(i); return h === null ? null : `${fix(h, 0)} %`; }],
  ["limits", (c, i) => {
    const s = c._sensors[i];
    const lo = num(s.warn_low), hi = num(s.warn_high);
    if (lo === null && hi === null) return null;
    return `${lo === null ? "…" : fix(lo, 0)} – ${hi === null ? "…" : fix(hi, 0)} ${c.reading(i).unit}`;
  }],
  ["updated", (c, i) => { const s = c.reading(i); return s.changed ? hhmm(s.changed) : null; }],
];

class ThermometersCard extends HTMLElement {
  static getStubConfig(hass) {
    const ids = Object.keys((hass && hass.states) || {}).filter(
      (id) => id.startsWith("sensor.") && hass.states[id].attributes.device_class === "temperature"
    );
    return { sensors: ids.slice(0, 3) };
  }

  setConfig(config) {
    this._config = config || {};
    const list = Array.isArray(this._config.sensors) ? this._config.sensors : [];
    this._sensors = list
      .map((s) => (typeof s === "string" ? { entity: s } : s && typeof s === "object" ? { ...s } : null))
      .filter((s) => s && typeof s.entity === "string" && s.entity)
      .slice(0, MAX_SENSORS);
    this._used = new Set(this._sensors.flatMap((s) => [s.entity, s.humidity].filter((v) => typeof v === "string")));
    this._seen = new Map();
    this._hist = {};
    this._histAt = 0;
    this._built = false;
    if (this._hass) {
      this._update();
      this._fetchHistory();
    }
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    let changed = first || !this._built;
    for (const id of this._used) {
      if (this._seen.get(id) !== hass.states[id]) {
        this._seen.set(id, hass.states[id]);
        changed = true;
      }
    }
    if (changed) this._update();
    if (first || Date.now() - this._histAt > HISTORY_REFRESH_MS) this._fetchHistory();
  }

  connectedCallback() {
    if (!this._timer) this._timer = setInterval(() => this._fetchHistory(), HISTORY_REFRESH_MS);
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
  }

  getCardSize() {
    const n = (this._sensors || []).length;
    return this._config && this._config.details === false ? 6 : 6 + Math.ceil(n / 2) * 3;
  }

  // ---- values -----------------------------------------------------------
  t(key) {
    return (I18N[this._lang] || I18N.en)[key] || I18N.en[key] || key;
  }

  reading(i) {
    const s = this._sensors[i];
    const st = this._hass && this._hass.states[s.entity];
    const unit = (st && st.attributes.unit_of_measurement) || "°C";
    const ok = st && !BAD_STATES.has(String(st.state).toLowerCase());
    return {
      value: ok ? num(st.state) : null,
      unit,
      name: s.name || (st && st.attributes.friendly_name) || s.entity,
      changed: st ? Date.parse(st.last_changed) : null,
    };
  }

  humidity(i) {
    const id = this._sensors[i].humidity;
    const st = id && this._hass && this._hass.states[id];
    return st ? num(st.state) : null;
  }

  // 24 h minimum / maximum / average, including the current value
  stats(i) {
    const h = this._hist[this._sensors[i].entity];
    const v = this.reading(i).value;
    if (!h && v === null) return null;
    const out = h ? { ...h } : { min: null, max: null, avg: null, minT: null, maxT: null, past: null };
    const now = Date.now();
    if (v !== null) {
      if (out.min === null || v < out.min) [out.min, out.minT] = [v, now];
      if (out.max === null || v > out.max) [out.max, out.maxT] = [v, now];
    }
    return out;
  }

  change(i) {
    const h = this._hist[this._sensors[i].entity];
    const v = this.reading(i).value;
    return h && h.past !== null && v !== null ? v - h.past : null;
  }

  // "high" | "low" | null
  outside(i) {
    const s = this._sensors[i];
    const v = this.reading(i).value;
    if (v === null) return null;
    if (num(s.warn_high) !== null && v > num(s.warn_high)) return "high";
    if (num(s.warn_low) !== null && v < num(s.warn_low)) return "low";
    return null;
  }

  tfmt(v, unit) {
    return `${fix(v, 1)} ${unit}`;
  }

  celsius(v, unit) {
    return /F/i.test(unit) ? ((v - 32) * 5) / 9 : v;
  }

  color(i) {
    const s = this._sensors[i];
    if (s.color) return String(s.color);
    const r = this.reading(i);
    return r.value === null ? COLORS.idle : tempColor(this.celsius(r.value, r.unit));
  }

  // [lo, hi] of thermometer i: its own min/max, else the card's, else fitted to all values
  scaleOf(i) {
    const s = this._sensors[i];
    const cfg = this._config;
    let lo = num(s.min) ?? num(cfg.min);
    let hi = num(s.max) ?? num(cfg.max);
    if (lo === null || hi === null) {
      const vals = [];
      this._sensors.forEach((_, k) => {
        if (num(this._sensors[k].min) !== null || num(this._sensors[k].max) !== null) return;
        const st = this.stats(k);
        if (st) vals.push(st.min, st.max);
        for (const w of [this._sensors[k].warn_low, this._sensors[k].warn_high]) if (num(w) !== null) vals.push(num(w));
      });
      const real = vals.filter((v) => v !== null);
      const vmin = real.length ? Math.min(...real) : 0;
      const vmax = real.length ? Math.max(...real) : 30;
      const step = tickStep(Math.max(10, vmax - vmin + 4));
      if (lo === null) lo = Math.floor((vmin - 2) / step) * step;
      if (hi === null) hi = Math.ceil((vmax + 2) / step) * step;
    }
    if (hi <= lo) hi = lo + 10;
    return [lo, hi];
  }

  // ---- history ------------------------------------------------------------
  async _fetchHistory() {
    if (!this._hass || !this._sensors || !this._sensors.length || this._fetching) return;
    this._fetching = true;
    this._histAt = Date.now();
    const ids = [...new Set(this._sensors.map((s) => s.entity))];
    const end = Date.now();
    const start = end - DAY_MS;
    try {
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(start).toISOString(),
        end_time: new Date(end).toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
      const hist = {};
      for (const id of ids) hist[id] = ThermometersCard.summarize(res[id] || [], start, end);
      this._hist = hist;
    } catch (err) {
      // no history (recorder off or excluded entity): the card simply shows less
    } finally {
      this._fetching = false;
      this._update();
    }
  }

  // [{s, lu}] -> min / max with times, time-weighted average, value one hour ago
  static summarize(points, start, end) {
    const pts = points
      .map((p) => [Math.max(start, p.lu !== undefined ? p.lu * 1000 : Date.parse(p.last_updated)), num(p.s ?? p.state)])
      .filter((p) => p[1] !== null)
      .sort((a, b) => a[0] - b[0]);
    const out = { min: null, max: null, minT: null, maxT: null, avg: null, past: null };
    if (!pts.length) return out;
    let area = 0, time = 0;
    pts.forEach(([t, v], k) => {
      if (out.min === null || v < out.min) [out.min, out.minT] = [v, t];
      if (out.max === null || v > out.max) [out.max, out.maxT] = [v, t];
      const next = k + 1 < pts.length ? pts[k + 1][0] : end;
      area += v * (next - t);
      time += next - t;
      if (t <= end - 3600 * 1000) out.past = v;
    });
    out.avg = time > 0 ? area / time : pts[pts.length - 1][1];
    return out;
  }

  // ---- rendering --------------------------------------------------------
  _build() {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    const cfg = this._config || {};
    const therm = (s, i) => `
      <div class="therm" data-i="${i}" title="${esc(s.entity)}">
        <div class="v" data-f="v"></div>
        <div class="h" data-f="h"></div>
        <div class="body">
          <div class="scale" data-f="scale"></div>
          <div class="tube"><div class="col"><div class="fill" data-f="fill"></div></div></div>
          <div class="neck"></div>
          <div class="bulb"></div>
          <div class="range" data-f="range" hidden></div>
          <div class="limit high" data-f="whigh" hidden></div>
          <div class="limit low" data-f="wlow" hidden></div>
        </div>
        <div class="n" data-f="n"></div>
        <div class="tr" data-f="tr"></div>
      </div>`;
    const tiles = cfg.details === false ? "" : `<div class="tiles">${this._sensors.map(
      (s, i) => `<div class="tile" data-tile="${i}"><h4><ha-icon icon="mdi:thermometer"></ha-icon><span data-f="tn"></span></h4>${ROWS
        .map((r, ri) => `<div class="row" data-row="${ri}"><span class="k">${esc(this.t(r[0]))}</span><span class="val"></span></div>`)
        .join("")}</div>`
    ).join("")}</div>`;
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <ha-card><div class="inner">
        <div class="head">
          <div class="title">${esc(cfg.title || this.t("title"))}</div>
          <span class="chip" data-chip="alarm" hidden><ha-icon icon="mdi:check-circle"></ha-icon><span></span></span>
        </div>
        ${this._sensors.length ? `<div class="therms">${this._sensors.map(therm).join("")}</div>${tiles}`
          : `<div class="missing">${this.t("missing")}</div>`}
      </div></ha-card>`;
    this._el = {
      chip: this.shadowRoot.querySelector('[data-chip="alarm"]'),
      therms: [...this.shadowRoot.querySelectorAll(".therm")].map((el) => {
        const f = {};
        el.querySelectorAll("[data-f]").forEach((n) => (f[n.dataset.f] = n));
        el.addEventListener("click", () => this._moreInfo(this._sensors[Number(el.dataset.i)].entity));
        return { el, f, scaleKey: null };
      }),
      tiles: [...this.shadowRoot.querySelectorAll(".tile")].map((el) => ({
        el,
        name: el.querySelector('[data-f="tn"]'),
        rows: [...el.querySelectorAll(".row")],
      })),
    };
    this._built = true;
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  _update() {
    if (!this._config || !this._hass) return;
    const lang = this._config.language || (this._hass.locale && this._hass.locale.language) || this._hass.language || "en";
    const newLang = String(lang).toLowerCase().startsWith("pl") ? "pl" : "en";
    if (newLang !== this._lang) {
      this._lang = newLang;
      this._built = false;
    }
    const k = num(this._config.scale) ?? 1.1;
    this.style.setProperty("--k", String(clamp(k, 0.5, 3)));
    applyWidths(this, this._config.min_width, this._config.max_width);
    if (!this._built) this._build();
    if (!this._sensors.length) return;

    const problems = [];
    let anyLimits = false;
    this._sensors.forEach((s, i) => {
      const r = this.reading(i);
      const [lo, hi] = this.scaleOf(i);
      const pos = (v) => clamp((v - lo) / (hi - lo), 0, 1) * 100;
      const color = this.color(i);
      const out = this.outside(i);
      if (num(s.warn_low) !== null || num(s.warn_high) !== null) anyLimits = true;
      if (out) problems.push(`${r.name}: ${this.t(out === "high" ? "too_warm" : "too_cold")}`);
      const th = this._el.therms[i];
      th.el.style.setProperty("--c", color);
      th.el.classList.toggle("off", r.value === null);
      th.f.v.innerHTML = r.value === null ? "–" : `${fix(r.value, 1)}<small>${esc(r.unit)}</small>`;
      th.f.v.classList.toggle("bad", out !== null);
      const hum = this.humidity(i);
      th.f.h.innerHTML = hum === null ? "" : `<ha-icon icon="mdi:water-percent"></ha-icon>${fix(hum, 0)} %`;
      th.f.n.textContent = r.name;
      th.f.fill.style.height = r.value === null ? "0%" : `${pos(r.value)}%`;

      // scale ticks: rebuilt only when the scale changes
      const key = `${lo}|${hi}|${r.unit}`;
      if (th.scaleKey !== key) {
        th.scaleKey = key;
        const step = tickStep(hi - lo);
        const ticks = [];
        for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
          ticks.push(`<div class="tick" style="bottom:${pos(v)}%">${Number.isInteger(v) ? v : fix(v, 1)}</div>`);
          const m = v + step / 2;
          if (m < hi) ticks.push(`<div class="tick minor" style="bottom:${pos(m)}%"></div>`);
        }
        th.f.scale.innerHTML = ticks.join("");
      }

      // last 24 h range beside the tube (tube spans 3..160 px of the 196 px body)
      const st = this.stats(i);
      const tubeTop = 3 / 196, tubeH = 157 / 196;
      if (st && st.min !== null && st.max !== null) {
        const b = (1 - tubeTop - tubeH) * 100 + (pos(st.min) * tubeH);
        const h = Math.max(1.2, (pos(st.max) - pos(st.min)) * tubeH);
        th.f.range.style.bottom = `${b}%`;
        th.f.range.style.height = `${h}%`;
        th.f.range.title = `${this.t("range24")}: ${this.tfmt(st.min, r.unit)} – ${this.tfmt(st.max, r.unit)}`;
        th.f.range.hidden = false;
      } else th.f.range.hidden = true;
      for (const [f, w] of [["whigh", s.warn_high], ["wlow", s.warn_low]]) {
        const v = num(w);
        th.f[f].hidden = v === null || v < lo || v > hi;
        if (v !== null) th.f[f].style.bottom = `${(1 - tubeTop - tubeH) * 100 + pos(v) * tubeH}%`;
      }

      const d = this.change(i);
      if (d === null) th.f.tr.innerHTML = "";
      else {
        const icon = Math.abs(d) < STEADY ? "mdi:arrow-right" : d > 0 ? "mdi:arrow-top-right" : "mdi:arrow-bottom-right";
        th.f.tr.innerHTML = `<ha-icon icon="${icon}"></ha-icon> ${Math.abs(d) < STEADY ? this.t("steady") : `${d > 0 ? "+" : ""}${fix(d, 1)}`}`;
      }

      const tile = this._el.tiles[i];
      if (tile) {
        tile.el.style.setProperty("--c", color);
        tile.name.textContent = r.name;
        ROWS.forEach((row, ri) => {
          const value = row[1](this, i);
          const el = tile.rows[ri];
          el.hidden = value === null;
          if (value === null) return;
          const span = el.querySelector(".val");
          const text = typeof value === "object" ? value.text : value;
          span.textContent = text;
          span.title = text;
          span.classList.toggle("bad", typeof value === "object" && !!value.bad);
        });
      }
    });

    const chip = this._el.chip;
    chip.hidden = !anyLimits && !problems.length;
    chip.classList.toggle("alarm", problems.length > 0);
    chip.querySelector("ha-icon").setAttribute("icon", problems.length ? "mdi:alert" : "mdi:check-circle");
    chip.querySelector("span").textContent = problems.length ? problems.join(", ") : this.t("ok");
  }
}

// Light version: the thermometers only, without the detail tiles.
class ThermometersCardLight extends ThermometersCard {
  setConfig(config) {
    super.setConfig({ ...(config || {}), details: false });
  }
}

if (!customElements.get("thermometers-card")) {
  customElements.define("thermometers-card", ThermometersCard);
  customElements.define("thermometers-card-light", ThermometersCardLight);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "thermometers-card",
    name: "Thermometers",
    description: "Up to five temperature sensors as thermometers, with the last 24 hours and details.",
    preview: true,
  });
  window.customCards.push({
    type: "thermometers-card-light",
    name: "Thermometers (light)",
    description: "Up to five temperature sensors as thermometers, without the detail tiles.",
    preview: true,
  });
}
