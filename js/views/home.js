// Екран «Головна»: загальний капітал, баланси рахунків, кнопка «Додати витрату».
import { state, onChange, accountBalance, isIncluded } from "../state.js";
import { convert, getRatesInfo } from "../currency.js";
import { h, money, ACCOUNT_TYPES } from "../ui.js";
import { openOpEditor } from "./op-editor.js";
import { txRow } from "./operations.js";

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
    } else {
      el.append(h("h2", { class: "section-title" }, "Рахунки"),
        h("section", { class: "list card" }, state.accounts.map((a) => {
          const bal = accountBalance(a);
          const inBase = a.currency !== base ? convert(bal, a.currency, base) : null;
          return h("a", { class: "row" + (isIncluded(a) ? "" : " excluded"), href: "#/accounts" },
            h("span", { class: "row-icon" }, ACCOUNT_TYPES[a.type]?.icon || "💳"),
            h("span", { class: "row-main" },
              h("span", { class: "row-title" }, a.name),
              h("small", { class: "muted" }, (a.members?.length > 1 ? "👥 спільний" : "особистий") + (isIncluded(a) ? "" : " · не в загальному балансі"))),
            h("span", { class: "row-amount" + (bal < 0 ? " neg" : "") },
              money(bal, a.currency),
              inBase !== null ? h("small", { class: "muted" }, "≈ " + money(inBase, base)) : null));
        })));
    }

    if (state.transactions.length) {
      el.append(h("h2", { class: "section-title" }, "Останні операції"),
        h("section", { class: "list card" }, state.transactions.slice(0, 5).map(txRow)),
        h("a", { class: "more-link", href: "#/operations" }, "Усі операції →"));
    }

    el.append(h("button", { class: "fab", onclick: () => openOpEditor(null, { type: "expense" }) }, "＋ Додати витрату"));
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
