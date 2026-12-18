// Екран «Статистика»: дві вкладки — «Витрати і доходи» та «Цінні папери».
import { state, onChange, accountBalance, allTx, ensureHistory } from "../state.js";
import { convert } from "../currency.js";
import { h, money } from "../ui.js";
import { periodRange, txRow } from "./operations.js";
import { openTrade } from "./trade.js";

const ui = { tab: "flow", period: "month", catKind: "expense" };
const PERIODS = [["month", "Цей місяць"], ["prev", "Минулий"], ["3m", "3 місяці"], ["year", "Рік"], ["all", "Весь час"]];
const MONTHS = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
const SVG = "http://www.w3.org/2000/svg";

function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  kids.flat().forEach((k) => k != null && el.append(k instanceof Node ? k : document.createTextNode(String(k))));
  return el;
}

const base = () => state.settings.baseCurrency;
const accCur = (id) => state.accounts.find((a) => a.id === id)?.currency || base();
const inBase = (amount, cur) => convert(amount, cur, base()) ?? 0;
const ym = (d) => d.slice(0, 7);
const pad = (n) => String(n).padStart(2, "0");
const shortMoney = (v) => {
  const a = Math.abs(v);
  const t = a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e4 ? Math.round(a / 1e3) + "k" : a >= 1e3 ? (a / 1e3).toFixed(1) + "k" : Math.round(a);
  return (v < 0 ? "−" : "") + t;
};

// Попередній період такої ж довжини — для порівняння.
function prevRange(p) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const r = (a, b) => [`${a.getFullYear()}-${pad(a.getMonth() + 1)}-${pad(a.getDate())}`, `${b.getFullYear()}-${pad(b.getMonth() + 1)}-${pad(b.getDate())}`];
  if (p === "month") return r(new Date(y, m - 1, 1), new Date(y, m, 0));
  if (p === "prev") return r(new Date(y, m - 2, 1), new Date(y, m - 1, 0));
  if (p === "3m") return r(new Date(y, m - 5, 1), new Date(y, m - 2, 0));
  if (p === "year") return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  return null;
}

function flowTotals(from, to) {
  let exp = 0, inc = 0;
  for (const t of allTx()) {
    if (t.date < from || t.date > to) continue;
    if (t.type === "expense") exp += inBase(t.amount, accCur(t.accountId));
    else if (t.type === "income") inc += inBase(t.amount, accCur(t.accountId));
  }
  return { exp, inc };
}

function monthsFor(p) {
  const now = new Date();
  let end = new Date(now.getFullYear(), now.getMonth(), 1), count = 6;
  if (p === "prev") end = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  if (p === "year") { end = new Date(now.getFullYear(), 11, 1); count = 12; }
  if (p === "all") count = 12;
  const list = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
    list.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: MONTHS[d.getMonth()] });
  }
  return list;
}

function delta(cur, prev, goodWhenUp) {
  if (prev == null || prev === 0) return null;
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  const up = pct >= 0;
  const good = goodWhenUp ? up : !up;
  return h("small", { class: "delta " + (good ? "good" : "bad") }, `${up ? "▲" : "▼"} ${Math.abs(pct).toFixed(0)}% до попер.`);
}

function tile(label, value, extra) {
  return h("div", { class: "tile" }, h("small", { class: "muted" }, label), h("b", {}, value), extra);
}

// Згруповані стовпчики по місяцях (2 серії), з підказкою при дотику.
function groupedBars(months, series, readout) {
  const W = 340, H = 180, padL = 36, padB = 22, padT = 8;
  const max = Math.max(1, ...series.flatMap((sr) => sr.values));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v) => padT + (H - padT - padB) * (1 - v / top);
  const gw = (W - padL) / months.length, bw = Math.min(14, (gw - 8) / series.length);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img" });
  for (let v = 0; v <= top + 1e-9; v += step) {
    svg.append(s("line", { x1: padL, x2: W, y1: y(v), y2: y(v), class: v === 0 ? "axis" : "grid" }),
      s("text", { x: padL - 6, y: y(v) + 4, class: "tick", "text-anchor": "end" }, shortMoney(v)));
  }
  months.forEach((m, i) => {
    const gx = padL + i * gw + (gw - bw * series.length - 2 * (series.length - 1)) / 2;
    const g = s("g", { class: "bar-group" });
    series.forEach((sr, k) => {
      const v = sr.values[i], x = gx + k * (bw + 2), yy = y(v), hgt = Math.max(0, y(0) - yy);
      if (hgt > 0) g.append(s("path", { d: roundTop(x, yy, bw, hgt, Math.min(4, bw / 2, hgt)), fill: `var(${sr.color})` }));
    });
    g.append(s("rect", { x: padL + i * gw, y: padT, width: gw, height: H - padT - padB, class: "hit" }));
    g.append(s("text", { x: padL + i * gw + gw / 2, y: H - 6, class: "tick", "text-anchor": "middle" }, m.label));
    const show = () => {
      svg.querySelectorAll(".bar-group").forEach((n) => n.classList.remove("on"));
      g.classList.add("on");
      readout(m, series.map((sr) => sr.values[i]));
    };
    g.addEventListener("click", show); g.addEventListener("mouseenter", show);
    svg.append(g);
  });
  return svg;
}

function roundTop(x, y, w, hgt, r) {
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

function niceStep(max) {
  const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// Горизонтальні смуги (категорії): назва, смуга, сума і відсоток.
function hbars(rows, total, color) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return h("div", { class: "hbars" }, rows.map((r) =>
    h("div", { class: "hbar" },
      h("div", { class: "hbar-top" }, h("span", {}, r.label),
        h("span", { class: "hbar-val" }, money(r.value, base()), total ? h("small", { class: "muted" }, ` ${((r.value / total) * 100).toFixed(0)}%`) : null)),
      h("div", { class: "hbar-track" }, h("div", { class: "hbar-fill", style: `width:${(Math.abs(r.value) / max) * 100}%;background:var(${r.color || color})` })))));
}

function renderFlow(el) {
  const [from, to] = periodRange(ui.period);
  const cur = flowTotals(from, to);
  const pr = prevRange(ui.period);
  const prev = pr ? flowTotals(pr[0], pr[1]) : null;

  el.append(h("section", { class: "tiles" },
    tile("Витрати", money(cur.exp, base()), prev ? delta(cur.exp, prev.exp, false) : null),
    tile("Доходи", money(cur.inc, base()), prev ? delta(cur.inc, prev.inc, true) : null),
    tile("Різниця", money(cur.inc - cur.exp, base()), null)));

  // Діаграма 1: доходи і витрати по місяцях
  const months = monthsFor(ui.period);
  const idx = Object.fromEntries(months.map((m, i) => [m.key, i]));
  const inc = months.map(() => 0), exp = months.map(() => 0);
  for (const t of allTx()) {
    const i = idx[ym(t.date || "")];
    if (i === undefined) continue;
    if (t.type === "expense") exp[i] += inBase(t.amount, accCur(t.accountId));
    if (t.type === "income") inc[i] += inBase(t.amount, accCur(t.accountId));
  }
  const readout = h("div", { class: "readout muted" }, "Торкнись стовпчика, щоб побачити суми");
  const showRead = (m, [a, b]) => {
    readout.innerHTML = "";
    readout.append(h("b", {}, m.label + ": "), h("span", { class: "dot", style: "background:var(--viz-inc)" }), ` доходи ${money(a, base())}  `,
      h("span", { class: "dot", style: "background:var(--viz-exp)" }), ` витрати ${money(b, base())}`);
  };
  el.append(h("section", { class: "card viz" },
    h("h2", {}, "Доходи і витрати по місяцях"),
    h("div", { class: "legend" }, h("span", {}, h("span", { class: "dot", style: "background:var(--viz-inc)" }), "Доходи"),
      h("span", {}, h("span", { class: "dot", style: "background:var(--viz-exp)" }), "Витрати")),
    groupedBars(months, [{ values: inc, color: "--viz-inc" }, { values: exp, color: "--viz-exp" }], showRead),
    readout));

  // Діаграма 2: за категоріями
  const kind = ui.catKind;
  const byCat = new Map();
  for (const t of allTx()) {
    if (t.type !== kind || t.date < from || t.date > to) continue;
    const c = t.category || "Без категорії";
    byCat.set(c, (byCat.get(c) || 0) + inBase(t.amount, accCur(t.accountId)));
  }
  let rows = [...byCat].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  if (rows.length > 8) {
    const rest = rows.slice(7).reduce((x, r) => x + r.value, 0);
    rows = [...rows.slice(0, 7), { label: "Інше", value: rest }];
  }
  const total = rows.reduce((x, r) => x + r.value, 0);
  const seg = h("div", { class: "seg small" },
    [["expense", "Витрати"], ["income", "Доходи"]].map(([k, l]) =>
      h("button", { type: "button", class: ui.catKind === k ? "active" : "", onclick: () => { ui.catKind = k; draw(); } }, l)));
  el.append(h("section", { class: "card viz" },
    h("h2", {}, "За категоріями"), seg,
    rows.length ? hbars(rows, total, kind === "expense" ? "--viz-exp" : "--viz-inc")
      : h("p", { class: "muted center" }, "За цей період даних немає")));
}

function renderInvest(el) {
  const assets = state.accounts.filter((a) => a.type === "investment");
  if (!assets.length) {
    el.append(h("section", { class: "card center muted" }, "Інвестиційних рахунків ще немає. Створи їх у розділі «Рахунки»."));
    return;
  }
  let cost = 0, value = 0;
  const rows = assets.map((a) => {
    const c = Number(a.initialBalance) || 0, v = accountBalance(a);
    cost += inBase(c, a.currency); value += inBase(v, a.currency);
    return { a, c, v, pl: v - c, pct: c ? ((v - c) / c) * 100 : 0 };
  });
  const pl = value - cost, plPct = cost ? (pl / cost) * 100 : 0;
  el.append(h("section", { class: "tiles" },
    tile("Вкладено", money(cost, base())),
    tile("Вартість зараз", money(value, base())),
    tile("Прибуток", money(pl, base()), h("small", { class: "delta " + (pl >= 0 ? "good" : "bad") }, `${pl >= 0 ? "▲" : "▼"} ${Math.abs(plPct).toFixed(1)}%`))));

  // Прибуток / збиток по активах (у % від вкладеного)
  el.append(h("section", { class: "card viz" },
    h("h2", {}, "Прибуток по активах"),
    h("div", { class: "hbars" }, rows.sort((x, y) => y.pct - x.pct).map((r) => {
      const max = Math.max(1, ...rows.map((q) => Math.abs(q.pct)));
      const w = (Math.abs(r.pct) / max) * 50;
      return h("div", { class: "hbar" },
        h("div", { class: "hbar-top" }, h("span", {}, r.a.name),
          h("span", { class: "hbar-val" }, `${r.pct >= 0 ? "+" : "−"}${Math.abs(r.pct).toFixed(1)}%`, h("small", { class: "muted" }, ` ${r.pl >= 0 ? "+" : "−"}${money(Math.abs(r.pl), r.a.currency)}`))),
        h("div", { class: "hbar-track div" },
          h("div", { class: "hbar-fill", style: `position:absolute;${r.pct >= 0 ? "left:50%" : `right:50%`};width:${w}%;background:var(${r.pct >= 0 ? "--viz-gain" : "--viz-loss"})` }),
          h("div", { class: "mid" })));
    }))));

  // Таблиця активів
  el.append(h("section", { class: "card viz" }, h("h2", {}, "Активи"),
    h("div", { class: "table-wrap" }, h("table", { class: "tbl" },
      h("thead", {}, h("tr", {}, ["Актив", "Шт", "Сер. ціна", "Ціна", "Вартість"].map((t) => h("th", {}, t)))),
      h("tbody", {}, rows.map((r) => h("tr", {},
        h("td", {}, r.a.name), h("td", {}, r.a.quantity ?? "—"),
        h("td", {}, r.a.startPrice != null ? money(r.a.startPrice, r.a.currency) : "—"),
        h("td", {}, r.a.currentPrice != null ? money(r.a.currentPrice, r.a.currency) : "—"),
        h("td", {}, money(r.v, r.a.currency)))))))));

  // Угоди за період
  const [from, to] = periodRange(ui.period);
  const trades = allTx().filter((t) => t.type === "trade" && t.date >= from && t.date <= to);
  let bought = 0, sold = 0, fees = 0, gifted = 0;
  for (const t of trades) {
    const v = inBase(t.tradeAmount ?? t.amount, t.tradeCurrency || accCur(t.accountId));
    if (t.side === "buy") bought += v; else if (t.side === "sell") sold += v; else gifted += v;
    fees += inBase(t.fee || 0, t.tradeCurrency || base());
  }
  el.append(h("section", { class: "tiles" },
    tile("Куплено", money(bought, base()), h("small", { class: "muted" }, `угод: ${trades.filter((t) => t.side === "buy").length}`)),
    tile("Продано", money(sold, base()), h("small", { class: "muted" }, `угод: ${trades.filter((t) => t.side === "sell").length}`)),
    tile("Комісії", money(fees, base())),
    gifted ? tile("Подаровано", money(gifted, base()), h("small", { class: "muted" }, `записів: ${trades.filter((t) => t.side === "gift").length}`)) : null));

  // Купівлі / продажі по місяцях
  const months = monthsFor(ui.period);
  const idx = Object.fromEntries(months.map((m, i) => [m.key, i]));
  const b = months.map(() => 0), sl = months.map(() => 0);
  for (const t of allTx()) {
    if (t.type !== "trade") continue;
    const i = idx[ym(t.date || "")];
    if (i === undefined) continue;
    const v = inBase(t.tradeAmount ?? t.amount, t.tradeCurrency || accCur(t.accountId));
    if (t.side === "buy") b[i] += v; else if (t.side === "sell") sl[i] += v;
  }
  const readout = h("div", { class: "readout muted" }, "Торкнись стовпчика, щоб побачити суми");
  el.append(h("section", { class: "card viz" },
    h("h2", {}, "Купівлі і продажі по місяцях"),
    h("div", { class: "legend" }, h("span", {}, h("span", { class: "dot", style: "background:var(--viz-buy)" }), "Купівлі"),
      h("span", {}, h("span", { class: "dot", style: "background:var(--viz-sell)" }), "Продажі")),
    groupedBars(months, [{ values: b, color: "--viz-buy" }, { values: sl, color: "--viz-sell" }], (m, [x, y]) => {
      readout.innerHTML = "";
      readout.append(h("b", {}, m.label + ": "), `куплено ${money(x, base())} · продано ${money(y, base())}`);
    }),
    readout));

  el.append(h("h2", { class: "section-title" }, "Угоди за період"),
    trades.length ? h("section", { class: "list card" }, trades.map(txRow))
      : h("section", { class: "card center muted" }, "Угод за цей період немає."),
    h("button", { class: "btn primary big", onclick: () => openTrade() }, "📈 Записати купівлю / продаж"));
}

let draw = () => {};
export function render(el) {
  draw = () => {
    el.innerHTML = "";
    el.append(
      h("header", { class: "page-head" }, h("h1", {}, "Статистика")),
      h("div", { class: "seg" }, [["flow", "Витрати і доходи"], ["invest", "Цінні папери"]].map(([k, l]) =>
        h("button", { type: "button", class: ui.tab === k ? "active" : "", onclick: () => { ui.tab = k; draw(); } }, l))),
      h("div", { class: "chips period" }, PERIODS.map(([k, l]) =>
        h("button", { type: "button", class: "chip" + (ui.period === k ? " active" : ""), onclick: () => { ui.period = k; draw(); } }, l))));
    if (!state.transactionsLoaded) { el.append(h("p", { class: "muted center" }, "Завантаження…")); return; }
    // Довантажуємо старіші операції: період, попередній період для порівняння і місяці на діаграмах.
    const pr = prevRange(ui.period);
    ensureHistory([periodRange(ui.period)[0], pr ? pr[0] : "9999", monthsFor(ui.period)[0].key + "-01"].sort()[0]);
    if (state.historyLoading) el.append(h("p", { class: "muted center" }, "Завантажую старіші операції…"));
    (ui.tab === "flow" ? renderFlow : renderInvest)(el);
  };
  draw();
  return onChange(draw);
}
