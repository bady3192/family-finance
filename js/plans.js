// Заплановані платежі (разові) і підписки (повторювані).
// Коли настає день платежу, застосунок нагадує, а операцію створює лише після «Сплачено».
import { db, fs } from "./firebase.js";
import { state } from "./state.js";
import { convert } from "./currency.js";
import { expenseCategories, saveCustomCategory } from "./categories.js";
import { h, sheet, field, select, parseAmount, toast, money, confirmBox, ACCOUNT_TYPES, CURRENCIES } from "./ui.js";
import { openOpEditor, todayStr } from "./views/op-editor.js";

export const PERIODS = { month: "Щомісяця", week: "Щотижня", quarter: "Раз на 3 місяці", year: "Щороку" };
const PER_MONTH = { month: 1, week: 52 / 12, quarter: 1 / 3, year: 1 / 12 };

const pad2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

export function addDays(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); }
export function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }

// Наступна дата підписки. day — «рідний» день місяця, щоб після 28 лютого знову було 31 березня.
export function nextOccurrence(s, period, day) {
  if (period === "week") return addDays(s, 7);
  const d = parse(s);
  const months = period === "year" ? 12 : period === "quarter" ? 3 : 1;
  const want = day || d.getDate();
  const first = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  first.setDate(Math.min(want, dim));
  return ymd(first);
}

export const isActive = (p) => !p.done && !!p.nextDate;

// Усі дати платежу між from і to (включно).
export function occurrences(p, from, to) {
  const res = [];
  if (!isActive(p)) return res;
  let d = p.nextDate;
  for (let i = 0; i < 500 && d <= to; i++) {
    if (d >= from) res.push(d);
    if (p.kind !== "sub") break;
    d = nextOccurrence(d, p.period, p.day);
  }
  return res;
}

export function planInBase(p, amount = p.amount) {
  return convert(amount, p.currency, state.settings.baseCurrency);
}

// Скільки підписки коштують на місяць (у базовій валюті).
export function monthlySubs() {
  let sum = 0;
  for (const p of state.plans) if (p.kind === "sub" && isActive(p)) sum += (planInBase(p) || 0) * (PER_MONTH[p.period] || 1);
  return sum;
}

export function whenText(date) {
  const n = daysBetween(todayStr(), date);
  if (n === 0) return "сьогодні";
  if (n === 1) return "завтра";
  if (n > 1) return `через ${n} дн.`;
  return `прострочено на ${-n} дн.`;
}

const fmtShort = (s) => parse(s).toLocaleDateString("uk-UA", { day: "numeric", month: "short" });

function advance(p) {
  const base = { lastPaidDate: todayStr(), updatedAt: fs.serverTimestamp() };
  if (p.kind === "sub") return { ...base, nextDate: nextOccurrence(p.nextDate, p.period, p.day) };
  return { ...base, done: true };
}

// «Сплачено»: відкриваємо звичайну форму операції з уже заповненими даними.
export function payPlan(p) {
  if (!state.accounts.some((a) => a.id === p.accountId)) { toast("Рахунок цього платежу видалено — зміни платіж"); openPlanEditor(p); return; }
  openOpEditor(null, {
    type: "expense", amount: p.amount, currency: p.currency, accountId: p.accountId,
    category: p.category, comment: p.title, date: todayStr(),
    note: `📅 Оплата «${p.title}» за ${fmtShort(p.nextDate)} — перевір суму й натисни «Додати».`,
    savedText: "Сплачено ✓",
    onBatch: (batch) => batch.update(fs.doc(db, "plans", p.id), advance(p))
  });
}

export async function skipPlan(p) {
  const q = p.kind === "sub"
    ? `Пропустити платіж «${p.title}» за ${fmtShort(p.nextDate)}? Операцію не буде створено, наступний — ${fmtShort(nextOccurrence(p.nextDate, p.period, p.day))}.`
    : `Скасувати платіж «${p.title}»? Операцію не буде створено.`;
  if (!confirmBox(q)) return;
  try { await fs.updateDoc(fs.doc(db, "plans", p.id), { ...advance(p), lastPaidDate: p.lastPaidDate || null, skipped: true }); toast(p.kind === "sub" ? "Пропущено" : "Скасовано"); }
  catch (e) { toast("Не вдалося: " + e.message); }
}

// Рядок платежу. date — конкретна дата (для підписки може бути майбутня).
export function planRow(p, date = p.nextDate) {
  const acc = state.accounts.find((a) => a.id === p.accountId);
  const n = daysBetween(todayStr(), date);
  const isNext = date === p.nextDate;
  const actionable = isNext && n <= 3; // кнопки — для найближчого платежу, коли він скоро
  const sub = [p.kind === "sub" ? "🔄 " + (PERIODS[p.period] || "").toLowerCase() : "📌 разовий",
    acc?.name || "рахунок видалено"].join(" · ");
  return h("div", { class: "plan-item" + (n < 0 && isNext ? " overdue" : n === 0 && isNext ? " due" : "") },
    h("button", { class: "row", onclick: () => openPlanEditor(p) },
      h("span", { class: "row-main" },
        h("span", { class: "row-title" }, p.title),
        h("small", { class: "muted" }, sub),
        h("small", { class: "when" }, fmtShort(date) + " · " + whenText(date))),
      h("span", { class: "row-amount neg" }, "−" + money(p.amount, p.currency),
        acc && acc.currency !== p.currency ? h("small", { class: "muted" }, "з " + acc.currency) : null)),
    actionable ? h("div", { class: "plan-actions" },
      h("button", { class: "btn primary", onclick: () => payPlan(p) }, "✓ Сплачено"),
      h("button", { class: "btn", onclick: () => skipPlan(p) }, p.kind === "sub" ? "Пропустити" : "Скасувати")) : null);
}

export function rulesWarning() {
  return h("section", { class: "card scan-note" },
    h("b", {}, "Потрібно оновити правила Firebase"),
    h("p", { class: "small" }, "Заплановані платежі зберігаються в новому розділі бази. Поки правила не оновлено, їх не можна додати."));
}

export function openPlanEditor(p = null, defaults = {}) {
  if (!state.accounts.length) { toast("Спершу створи рахунок у розділі «Рахунки»"); location.hash = "#/accounts"; return; }
  if (state.plansError === "rules") { sheet("Заплановані платежі", [rulesWarning()]); return; }
  const isNew = !p;
  let kind = p?.kind || defaults.kind || "sub";
  const accOptions = state.accounts.map((a) => [a.id, `${ACCOUNT_TYPES[a.type]?.icon || ""} ${a.name} (${a.currency})`]);
  const accountId = p && state.accounts.some((a) => a.id === p.accountId) ? p.accountId
    : (state.accounts.find((a) => a.id === localStorage.getItem("ff_last_account")) || state.accounts[0]).id;

  const title = h("input", { type: "text", maxlength: 60, placeholder: "Напр., Netflix або Страховка авто", value: p?.title || "" });
  const amount = h("input", { type: "text", inputmode: "decimal", class: "amount-input", placeholder: "0,00", value: p ? String(p.amount) : "" });
  const account = select(accOptions, accountId);
  const accCur = () => state.accounts.find((a) => a.id === account.value)?.currency || "PLN";
  const currency = select(CURRENCIES.map((c) => [c, c]), p?.currency || accCur());
  currency.classList.add("amount-cur");
  let prevCur = accCur();
  account.addEventListener("change", () => { if (currency.value === prevCur) currency.value = accCur(); prevCur = accCur(); });

  const cats = expenseCategories(state.settings);
  const catOpts = [...cats];
  if (p?.category && !catOpts.includes(p.category)) catOpts.unshift(p.category);
  const category = h("select", {}, catOpts.map((c) => h("option", { value: c, selected: c === (p?.category || "") ? true : null }, c)),
    h("option", { value: "__new" }, "＋ Нова категорія…"));
  if (!p) category.value = cats.find((c) => c.includes("Зв'язок")) || cats[0];
  category.addEventListener("change", async () => {
    if (category.value !== "__new") return;
    const name = (window.prompt("Назва нової категорії (можна з емодзі):") || "").trim();
    if (!name) { category.selectedIndex = 0; return; }
    await saveCustomCategory(name, "expense");
    category.prepend(h("option", { value: name }, name));
    category.value = name;
  });

  const date = h("input", { type: "date", value: p?.nextDate || defaults.date || todayStr() });
  const period = select(Object.entries(PERIODS), p?.period || "month");
  const periodField = field("Як часто", period);
  const dateField = field("Дата", date);

  const seg = h("div", { class: "seg" }, [["sub", "🔄 Підписка"], ["once", "📌 Разовий платіж"]].map(([k, l]) =>
    h("button", { type: "button", "data-k": k, onclick: () => { kind = k; sync(); } }, l)));
  const sync = () => {
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.k === kind));
    periodField.style.display = kind === "sub" ? "" : "none";
    dateField.querySelector("span").textContent = kind === "sub" ? "Дата наступного списання" : "Дата платежу";
  };

  const error = h("p", { class: "error" });
  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    const a = parseAmount(amount.value);
    if (!title.value.trim()) { error.textContent = "Вкажи назву"; return; }
    if (!(a > 0)) { error.textContent = "Вкажи суму більше нуля"; return; }
    if (!date.value) { error.textContent = "Вкажи дату"; return; }
    const acc = state.accounts.find((x) => x.id === account.value);
    const data = {
      kind, title: title.value.trim(), amount: Math.round(a * 100) / 100, currency: currency.value,
      accountId: acc.id, category: category.value === "__new" ? cats[0] : category.value,
      nextDate: date.value, period: kind === "sub" ? period.value : null,
      day: Number(date.value.slice(8, 10)), done: false, skipped: false,
      members: [...new Set([state.user.email, ...(acc.members || [])])],
      updatedAt: fs.serverTimestamp()
    };
    save.disabled = true;
    try {
      if (isNew) await fs.addDoc(fs.collection(db, "plans"), { ...data, createdBy: state.user.uid, createdByName: state.user.name, createdByEmail: state.user.email, createdAt: fs.serverTimestamp() });
      else await fs.updateDoc(fs.doc(db, "plans", p.id), data);
      close(); toast(isNew ? "Додано" : "Збережено");
    } catch (e) { console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false; }
  } }, isNew ? "Додати" : "Зберегти");

  const del = isNew ? null : h("button", { class: "btn danger big", onclick: async () => {
    if (!confirmBox(`Видалити «${p.title}»? Уже сплачені операції залишаться.`)) return;
    try { await fs.deleteDoc(fs.doc(db, "plans", p.id)); close(); toast("Видалено"); }
    catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, p.kind === "sub" ? "Видалити підписку" : "Видалити платіж");

  const actions = !isNew && isActive(p) ? h("div", { class: "plan-actions" },
    h("button", { class: "btn primary", onclick: () => { close(); payPlan(p); } }, "✓ Сплачено"),
    h("button", { class: "btn", onclick: () => { close(); skipPlan(p); } }, p.kind === "sub" ? "Пропустити" : "Скасувати")) : null;

  const close = sheet(isNew ? "Новий платіж" : p.title, [
    !isNew && isActive(p) ? h("p", { class: "scan-note" }, `Наступний платіж: ${fmtShort(p.nextDate)} (${whenText(p.nextDate)})`) : null,
    actions,
    seg,
    field("Назва", title),
    h("label", { class: "amount-row" }, amount, currency),
    field("Рахунок", account),
    field("Категорія", category),
    dateField, periodField,
    h("p", { class: "muted small" }, "У день платежу з'явиться нагадування з кнопкою «Сплачено». Операція створюється лише після підтвердження."),
    error, save, del
  ]);
  sync();
  if (isNew) setTimeout(() => title.focus(), 250);
}
