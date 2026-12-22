// Екран «Операції»: список з фільтрами за рахунком, категорією, періодом і автором.
import { state, onChange, allTx, ensureHistory } from "../state.js";
import { convert } from "../currency.js";
import { h, money, select } from "../ui.js";
import { openOpEditor } from "./op-editor.js";
import { openTradeView } from "./trade.js";
import { openAdjustView, adjustText } from "./adjust.js";

// Фільтри запам'ятовуються, поки застосунок відкритий.
const filters = { period: "month", account: "", category: "", author: "" };

const PERIODS = [
  ["month", "Цей місяць"], ["prev", "Минулий місяць"], ["3m", "Останні 3 місяці"],
  ["year", "Цей рік"], ["all", "Весь час"]
];

function ymd(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }

export function periodRange(p) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (p === "month") return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
  if (p === "prev") return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
  if (p === "3m") return [ymd(new Date(y, m - 2, 1)), ymd(new Date(y, m + 1, 0))];
  if (p === "year") return [`${y}-01-01`, `${y}-12-31`];
  return ["0000", "9999"];
}

export function filterTx(f) {
  const [from, to] = periodRange(f.period);
  ensureHistory(from);
  return allTx().filter((t) =>
    t.date >= from && t.date <= to &&
    (!f.account || t.accountId === f.account || t.toAccountId === f.account) &&
    (!f.category || t.category === f.category) &&
    (!f.author || t.createdByEmail === f.author));
}

const fmtDate = (s) => new Date(s + "T00:00:00").toLocaleDateString("uk-UA", { weekday: "short", day: "numeric", month: "long" });

function tradeRow(t) {
  const asset = state.accounts.find((a) => a.id === t.toAccountId);
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const buy = t.side === "buy", gift = t.side === "gift";
  return h("button", { class: "row", onclick: () => openTradeView(t) },
    h("span", { class: "row-main" },
      h("span", { class: "row-title" }, (gift ? "🎁 Подарунок: " : buy ? "📈 Купівля: " : "📉 Продаж: ") + (asset?.name || "актив")),
      h("small", { class: "muted" }, `${t.quantity} шт × ${money(t.price, t.tradeCurrency)}` + (gift ? " · без оплати" : ` · ${acc?.name || "?"}`)),
      t.comment ? h("small", { class: "muted comment" }, "💬 " + t.comment) : null),
    gift ? h("span", { class: "row-amount pos" }, "+" + t.quantity + " шт")
      : h("span", { class: "row-amount " + (buy ? "neg" : "pos") }, (buy ? "−" : "+") + money(t.amount, acc?.currency || "")));
}

function adjustRow(t) {
  const acc = state.accounts.find((a) => a.id === t.accountId);
  return h("button", { class: "row", onclick: () => openAdjustView(t) },
    h("span", { class: "row-main" },
      h("span", { class: "row-title" }, "⚖️ Коригування балансу"),
      h("small", { class: "muted" }, (acc?.name || "?") + (typeof t.newBalance === "number" ? " · стало " + money(t.newBalance, acc?.currency || "") : "")),
      t.comment ? h("small", { class: "muted comment" }, "💬 " + t.comment) : null),
    h("span", { class: "row-amount " + (t.amount < 0 ? "neg" : "pos") }, adjustText(t.amount, acc?.currency || "")));
}

export function txRow(t) {
  if (t.type === "trade") return tradeRow(t);
  if (t.type === "adjust") return adjustRow(t);
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const to = state.accounts.find((a) => a.id === t.toAccountId);
  const cur = acc?.currency || "";
  const title = t.type === "transfer" ? "🔁 Переказ" : (t.category || "Без категорії");
  const sub = t.type === "transfer"
    ? `${acc?.name || "?"} → ${to?.name || "інший рахунок"}`
    : (acc?.name || "?");
  const amountText = t.type === "expense" ? "−" + money(t.amount, cur)
    : t.type === "income" ? "+" + money(t.amount, cur) : money(t.amount, cur);
  const mine = t.createdByEmail === state.user.email;
  return h("button", { class: "row", onclick: () => openOpEditor(t) },
    h("span", { class: "row-main" },
      h("span", { class: "row-title" }, title),
      h("small", { class: "muted" }, sub + (mine ? "" : " · " + (t.createdByName || t.createdByEmail || "").split(" ")[0])),
      t.items?.length ? h("small", { class: "muted comment" }, `📝 ${t.items.length}: ` + t.items.map((i) => i.name).join(", ")) : null,
      t.comment ? h("small", { class: "muted comment" }, "💬 " + t.comment) : null),
    h("span", { class: "row-amount " + (t.type === "expense" ? "neg" : t.type === "income" ? "pos" : "") },
      amountText,
      t.type === "transfer" && to && to.currency !== cur ? h("small", { class: "muted" }, "→ " + money(t.toAmount, to.currency)) : null,
      t.origCurrency ? h("small", { class: "muted" }, money(t.origAmount, t.origCurrency)) : null));
}

export function render(el) {
  const draw = () => {
    el.innerHTML = "";
    const base = state.settings.baseCurrency;

    const mk = (key, options) => {
      const s = select(options, filters[key]);
      s.addEventListener("change", () => { filters[key] = s.value; draw(); });
      return s;
    };
    ensureHistory(periodRange(filters.period)[0]);
    const all = allTx();
    const cats = [...new Set(all.map((t) => t.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "uk"));
    const authors = new Map();
    all.forEach((t) => t.createdByEmail && authors.set(t.createdByEmail, t.createdByName || t.createdByEmail));

    // Якщо обраний рахунок / категорію видалили — скидаємо фільтр.
    if (filters.account && state.accountsLoaded && !state.accounts.some((a) => a.id === filters.account)) filters.account = "";
    if (filters.category && state.transactionsLoaded && !state.historyLoading && !cats.includes(filters.category)) filters.category = "";
    const list = filterTx(filters);
    let exp = 0, inc = 0;
    for (const t of list) {
      if (t.type !== "expense" && t.type !== "income") continue; // перекази, угоди, коригування
      const v = convert(t.amount, state.accounts.find((a) => a.id === t.accountId)?.currency || base, base) || 0;
      if (t.type === "expense") exp += v; else inc += v;
    }

    el.append(
      h("header", { class: "page-head" },
        h("h1", {}, "Операції"),
        h("button", { class: "btn primary", onclick: () => openOpEditor(null, { accountId: filters.account || undefined }) }, "＋ Нова")),
      h("section", { class: "card filters" },
        mk("period", PERIODS),
        mk("account", [["", "Усі рахунки"], ...state.accounts.map((a) => [a.id, a.name])]),
        mk("category", [["", "Усі категорії"], ...cats.map((c) => [c, c])]),
        mk("author", [["", "Усі автори"], ...[...authors].map(([e, n]) => [e, e === state.user.email ? "Я" : n])])),
      h("section", { class: "card totals" },
        h("div", {}, h("small", { class: "muted" }, "Витрати"), h("b", { class: "neg" }, money(exp, base))),
        h("div", {}, h("small", { class: "muted" }, "Доходи"), h("b", { class: "pos" }, money(inc, base))),
        h("div", {}, h("small", { class: "muted" }, "Різниця"), h("b", {}, money(inc - exp, base))))
    );

    if (!state.transactionsLoaded) { el.append(h("p", { class: "muted center" }, "Завантаження…")); return; }
    if (state.historyLoading) el.append(h("p", { class: "muted center" }, "Завантажую старіші операції…"));
    if (!list.length) {
      if (state.historyLoading) return;
      el.append(h("section", { class: "card center muted" },
        all.length ? "За обраними фільтрами операцій немає." : "Операцій ще немає. Натисни «＋ Нова», щоб додати першу."));
      return;
    }

    let curDate = null, group = null;
    for (const t of list) {
      if (t.date !== curDate) {
        curDate = t.date;
        group = h("section", { class: "list card" });
        el.append(h("h2", { class: "section-title" }, fmtDate(t.date)), group);
      }
      group.append(txRow(t));
    }
  };
  draw();
  return onChange(draw);
}
