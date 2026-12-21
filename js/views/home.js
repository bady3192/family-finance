// Екран «Головна»: загальний капітал, баланси рахунків, кнопка «Додати витрату».
import { state, onChange, accountBalance, isIncluded } from "../state.js";
import { convert, getRatesInfo } from "../currency.js";
import { h, money } from "../ui.js";
import { openAddMenu, openOpEditor } from "./op-editor.js";
import { openTrade } from "./trade.js";
import { openAdjust } from "./adjust.js";
import { txRow } from "./operations.js";
import { planRow, isActive, addDays } from "../plans.js";
import { todayStr } from "./op-editor.js";

export function render(el) {
  const draw = () => {
    el.innerHTML = "";
    const base = state.settings.baseCurrency;
    let total = 0, missing = false;
    for (const a of state.accounts) {
      if (!isIncluded(a)) continue;
      const v = convert(accountBalance(a), a.currency, base);
      if (v === null) missing = true; else total += v;
    }

    el.append(
      h("header", { class: "page-head" }, h("h1", {}, "Привіт, " + (state.user.name || "").split(" ")[0] + "!")),
      h("section", { class: "card hero" },
        h("div", { class: "muted" }, "Загальний капітал"),
        h("div", { class: "hero-sum" }, money(total, base)),
        missing ? h("small", { class: "muted" }, "Курси валют ще завантажуються…")
          : h("small", { class: "muted" }, ratesLine()))
    );

    if (!state.accountsLoaded) { el.append(h("p", { class: "muted center" }, "Завантаження рахунків…")); }
    else if (state.error) { el.append(h("p", { class: "error" }, "Помилка доступу до бази: " + state.error)); }
    else if (!state.accounts.length) {
      el.append(h("section", { class: "card center" },
        h("p", {}, "У тебе ще немає рахунків."),
        h("a", { class: "btn primary", href: "#/accounts" }, "Створити перший рахунок")));
    }

    if (state.accounts.length) {
      el.append(h("div", { class: "quick-actions" },
        h("button", { class: "btn quick", onclick: () => openOpEditor(null, { type: "transfer" }) }, "🔁 Переказ"),
        h("button", { class: "btn quick", onclick: () => openTrade({ side: "buy" }) }, "📈 Купівля / продаж")),
        h("button", { class: "btn quick wide", onclick: () => openAdjust(null) }, "⚖️ Коригувати баланс"));
    }

    // Найближчі платежі: прострочені, сьогоднішні і на 7 днів уперед.
    const soon = addDays(todayStr(), 7);
    const upcoming = state.plans.filter((p) => isActive(p) && p.nextDate <= soon);
    if (upcoming.length) {
      el.append(h("h2", { class: "section-title" }, "Найближчі платежі"),
        h("section", { class: "list card" }, upcoming.slice(0, 5).map((p) => planRow(p))),
        h("a", { class: "more-link", href: "#/calendar" }, "Календар →"));
    }

    if (state.transactions.length) {
      el.append(h("h2", { class: "section-title" }, "Останні операції"),
        h("section", { class: "list card" }, state.transactions.slice(0, 5).map(txRow)),
        h("a", { class: "more-link", href: "#/operations" }, "Усі операції →"));
    }

    el.append(h("button", { class: "fab", onclick: openAddMenu }, "＋ Додати витрату"));
  };
  draw();
  return onChange(draw);
}

function ratesLine() {
  const { rates, date, manual } = getRatesInfo();
  const parts = ["EUR", "USD", "UAH"].map((c) => {
    const r = manual[c] || rates[c];
    return r ? `${c} ${r.toFixed(c === "UAH" ? 4 : 3)}` : null;
  }).filter(Boolean);
  return parts.length ? `Курс до PLN${date ? " (НБП, " + date + ")" : ""}: ${parts.join(" · ")}` : "";
}
