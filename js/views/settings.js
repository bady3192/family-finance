// Екран «Налаштування»: базова валюта, курси, категорії, вихід.
import { auth, authMod } from "../firebase.js";
import { state, onChange, saveSettings } from "../state.js";
import { getRatesInfo } from "../currency.js";
import { DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES } from "../categories.js";
import { h, CURRENCIES, field, select, parseAmount, toast } from "../ui.js";

export function render(el) {
  const draw = () => {
    el.innerHTML = "";
    const s = state.settings;

    // Базова валюта
    const base = select(CURRENCIES.map((c) => [c, c]), s.baseCurrency);
    base.addEventListener("change", () => saveSettings({ baseCurrency: base.value }).then(() => toast("Збережено")));

    // Курси
    const { rates, date } = getRatesInfo();
    const rateRows = ["EUR", "USD", "UAH"].map((c) => {
      const inp = h("input", { type: "text", inputmode: "decimal", value: s.manualRates?.[c] ?? "", placeholder: rates[c] ? "НБП: " + rates[c] : "—" });
      inp.addEventListener("change", () => {
        const manualRates = { ...(s.manualRates || {}) };
        if (inp.value.trim() === "") delete manualRates[c];
        else {
          const v = parseAmount(inp.value);
          if (!(v > 0)) { toast("Курс має бути додатним числом"); return; }
          manualRates[c] = v;
        }
        saveSettings({ manualRates }).then(() => toast("Курс збережено"));
      });
      return field(`1 ${c} = ? PLN`, inp);
    });

    // Свої категорії
    const custom = s.customCategories || [];
    const catName = h("input", { type: "text", placeholder: "Напр., 🏋️ Спорт", maxlength: 40 });
    const catKind = select([["expense", "Витрата"], ["income", "Дохід"]], "expense");
    const addCat = () => {
      const name = catName.value.trim();
      if (!name) return;
      const all = [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES, ...custom.map((c) => c.name)];
      if (all.includes(name)) { toast("Така категорія вже є"); return; }
      saveSettings({ customCategories: [...custom, { name, kind: catKind.value }] }).then(() => toast("Категорію додано"));
    };

    el.append(
      h("header", { class: "page-head" }, h("h1", {}, "Налаштування")),
      h("section", { class: "card" },
        h("h2", {}, "Профіль"),
        h("p", {}, state.user.name, h("br"), h("small", { class: "muted" }, state.user.email))),
      h("section", { class: "card" },
        h("h2", {}, "Валюта"),
        field("Базова валюта (в ній рахується загальний капітал)", base)),
      h("section", { class: "card" },
        h("h2", {}, "Курси валют"),
        h("p", { class: "muted small" }, `Курси завантажуються автоматично з Національного банку Польщі${date ? " (на " + date + ")" : ""}. Якщо хочеш свій курс — впиши його; порожнє поле = курс НБП.`),
        rateRows),
      h("section", { class: "card" },
        h("h2", {}, "Категорії"),
        h("p", { class: "muted small" }, "Стандартні: " + DEFAULT_EXPENSE_CATEGORIES.join(", ")),
        h("div", { class: "chips" }, custom.length ? custom.map((c) => h("span", { class: "chip" },
          (c.kind === "income" ? "＋ " : "") + c.name,
          h("button", { type: "button", onclick: () => saveSettings({ customCategories: custom.filter((x) => x.name !== c.name) }) }, "✕")))
          : h("small", { class: "muted" }, "Своїх категорій ще немає.")),
        h("div", { class: "inline" }, catName, catKind, h("button", { class: "btn", onclick: addCat }, "Додати"))),
      h("button", { class: "btn danger big", onclick: () => authMod.signOut(auth) }, "Вийти з акаунта")
    );
  };
  draw();
  return onChange(draw);
}
