// Екран «Календар»: місяць по днях — скільки витрачено і які платежі заплановано.
// Під календарем — список підписок і разових запланованих платежів.
import { state, onChange, allTx, ensureHistory } from "../state.js";
import { convert } from "../currency.js";
import { h, money } from "../ui.js";
import { txRow } from "./operations.js";
import { openOpEditor, todayStr } from "./op-editor.js";
import { openPlanEditor, planRow, occurrences, isActive, monthlySubs, planInBase, rulesWarning } from "../plans.js";

const MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];
const pad2 = (n) => String(n).padStart(2, "0");

// Обраний місяць і день запам'ятовуються, поки застосунок відкритий.
const view = { y: null, m: null, selected: null };

// Коротка сума для клітинки: 45, 1 250, 12,3 тис.
function short(v) {
  const n = Math.round(v);
  if (n >= 10000) return (n / 1000).toLocaleString("uk-UA", { maximumFractionDigits: 1 }) + "k";
  return n.toLocaleString("uk-UA");
}

const fmtDay = (s) => new Date(s + "T00:00:00").toLocaleDateString("uk-UA", { weekday: "long", day: "numeric", month: "long" });

export function render(el) {
  const today = todayStr();
  if (view.y === null) { view.y = +today.slice(0, 4); view.m = +today.slice(5, 7) - 1; view.selected = today; }

  const draw = () => {
    el.innerHTML = "";
    const base = state.settings.baseCurrency;
    const { y, m } = view;
    const first = `${y}-${pad2(m + 1)}-01`;
    const dim = new Date(y, m + 1, 0).getDate();
    const last = `${y}-${pad2(m + 1)}-${pad2(dim)}`;
    ensureHistory(first);

    // Витрати й доходи по днях (у базовій валюті).
    const days = {};
    const day = (d) => (days[d] ||= { exp: 0, inc: 0, tx: [], plans: [] });
    let monthExp = 0, monthInc = 0;
    for (const t of allTx()) {
      if (t.date < first || t.date > last) continue;
      day(t.date).tx.push(t);
      if (t.type !== "expense" && t.type !== "income") continue;
      const v = convert(t.amount, state.accounts.find((a) => a.id === t.accountId)?.currency || base, base) || 0;
      if (t.type === "expense") { day(t.date).exp += v; monthExp += v; } else { day(t.date).inc += v; monthInc += v; }
    }
    // Заплановані платежі від сьогодні; прострочені (ще не сплачені) показуємо на сьогоднішньому дні.
    let planned = 0;
    const addPlan = (p, shownOn, d) => { day(shownOn).plans.push([p, d]); planned += planInBase(p) || 0; };
    for (const p of state.plans) {
      for (const d of occurrences(p, first, last)) if (d >= today) addPlan(p, d, d);
      if (isActive(p) && p.nextDate < today && today >= first && today <= last) addPlan(p, today, p.nextDate);
    }

    const go = (delta) => {
      const d = new Date(view.y, view.m + delta, 1);
      view.y = d.getFullYear(); view.m = d.getMonth();
      const thisMonth = today.slice(0, 7) === `${view.y}-${pad2(view.m + 1)}`;
      view.selected = thisMonth ? today : `${view.y}-${pad2(view.m + 1)}-01`;
      draw();
    };

    const offset = (new Date(y, m, 1).getDay() + 6) % 7; // понеділок — перший день тижня
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(h("div", { class: "cal-cell empty" }));
    for (let d = 1; d <= dim; d++) {
      const ds = `${y}-${pad2(m + 1)}-${pad2(d)}`;
      const info = days[ds];
      const overdue = info?.plans.some(([p, od]) => od < today && od === p.nextDate);
      cells.push(h("button", {
        class: "cal-cell" + (ds === today ? " today" : "") + (ds === view.selected ? " sel" : "") + (ds > today ? " future" : ""),
        onclick: () => { view.selected = ds; draw(); }
      },
        h("span", { class: "cal-num" }, d),
        info?.exp ? h("span", { class: "cal-exp" }, "−" + short(info.exp)) : null,
        info?.inc ? h("span", { class: "cal-inc" }, "+" + short(info.inc)) : null,
        info?.plans.length ? h("span", { class: "cal-plan" + (overdue ? " overdue" : "") }, "📅" + (info.plans.length > 1 ? info.plans.length : "")) : null));
    }

    el.append(
      h("header", { class: "page-head" },
        h("h1", {}, "Календар"),
        h("button", { class: "btn primary", onclick: () => openPlanEditor() }, "＋ Платіж")),
      ...(state.plansError === "rules" ? [rulesWarning()] : []),
      h("section", { class: "card cal" },
        h("div", { class: "cal-head" },
          h("button", { class: "icon-btn", onclick: () => go(-1), "aria-label": "Попередній місяць" }, "‹"),
          h("b", {}, `${MONTHS[m]} ${y}`),
          h("button", { class: "icon-btn", onclick: () => go(1), "aria-label": "Наступний місяць" }, "›")),
        h("div", { class: "cal-grid" }, WEEKDAYS.map((w) => h("div", { class: "cal-wd" }, w)), cells),
        state.historyLoading ? h("p", { class: "muted small center" }, "Завантажую операції за цей місяць…") : null),
      h("section", { class: "card totals" },
        h("div", {}, h("small", { class: "muted" }, "Витрачено"), h("b", { class: "neg" }, money(monthExp, base))),
        h("div", {}, h("small", { class: "muted" }, "Доходи"), h("b", { class: "pos" }, money(monthInc, base))),
        h("div", {}, h("small", { class: "muted" }, "Ще заплановано"), h("b", {}, money(planned, base))))
    );

    // Обраний день
    const sel = days[view.selected];
    el.append(h("h2", { class: "section-title day-title" }, fmtDay(view.selected),
      h("button", { class: "link-btn", onclick: () => openOpEditor(null, { date: view.selected }) }, "＋ Операція")));
    if (!sel || (!sel.tx.length && !sel.plans.length)) {
      el.append(h("section", { class: "card center muted small" }, view.selected > today ? "На цей день нічого не заплановано." : "У цей день операцій немає."));
    } else {
      if (sel.plans.length) el.append(h("section", { class: "list card" }, sel.plans.map(([p, d]) => planRow(p, d))));
      if (sel.tx.length) el.append(h("section", { class: "list card" }, sel.tx.map(txRow)));
    }

    // Підписки і разові платежі
    if (state.plansError !== "rules") {
      const subs = state.plans.filter((p) => p.kind === "sub" && isActive(p));
      const once = state.plans.filter((p) => p.kind !== "sub" && isActive(p));
      el.append(h("h2", { class: "section-title" }, "Підписки",
        subs.length ? h("small", { class: "muted sub-total" }, "≈ " + money(monthlySubs(), base) + " на місяць") : null));
      el.append(subs.length ? h("section", { class: "list card" }, subs.map((p) => planRow(p)))
        : h("button", { class: "card empty-add", onclick: () => openPlanEditor(null, { kind: "sub" }) }, "Підписок ще немає. ＋ Додати (Netflix, Spotify, спортзал…)"));
      el.append(h("h2", { class: "section-title" }, "Заплановані витрати"));
      el.append(once.length ? h("section", { class: "list card" }, once.map((p) => planRow(p)))
        : h("button", { class: "card empty-add", onclick: () => openPlanEditor(null, { kind: "once" }) }, "Нічого не заплановано. ＋ Додати разовий платіж (страховка, ремонт…)"));
    }
  };
  draw();
  return onChange(draw);
}

