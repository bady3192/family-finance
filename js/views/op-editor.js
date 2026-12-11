// Вікно додавання / редагування операції (витрата, дохід, переказ).
import { db, fs } from "../firebase.js";
import { state, txMembers } from "../state.js";
import { convert } from "../currency.js";
import { expenseCategories, incomeCategories, saveCustomCategory } from "../categories.js";
import { h, sheet, field, select, parseAmount, toast, confirmBox, ACCOUNT_TYPES } from "../ui.js";

const LAST_ACC = "ff_last_account";
const TYPES = { expense: "Витрата", income: "Дохід", transfer: "Переказ" };

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtNum(n) { return String(Math.round(n * 100) / 100); }

export function openOpEditor(tx = null, defaults = {}) {
  if (!state.accounts.length) { toast("Спершу створи рахунок у розділі «Рахунки»"); location.hash = "#/accounts"; return; }
  const isNew = !tx;
  let type = tx?.type || defaults.type || "expense";
  const accOptions = state.accounts.map((a) => [a.id, `${ACCOUNT_TYPES[a.type]?.icon || ""} ${a.name} (${a.currency})`]);
  const lastAcc = state.accounts.some((a) => a.id === localStorage.getItem(LAST_ACC)) ? localStorage.getItem(LAST_ACC) : state.accounts[0].id;

  const amount = h("input", { type: "text", inputmode: "decimal", class: "amount-input", placeholder: "0,00", value: tx ? fmtNum(tx.amount) : (defaults.amount ? fmtNum(defaults.amount) : "") });
  const amountCur = h("span", { class: "amount-cur" });
  const account = select(accOptions, tx?.accountId || defaults.accountId || lastAcc);
  const toAccount = select(accOptions, tx?.toAccountId || state.accounts.find((a) => a.id !== account.value)?.id);
  const toAmount = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00", value: tx?.toAmount != null ? fmtNum(tx.toAmount) : "" });
  let toAmountTouched = !!tx;
  toAmount.addEventListener("input", () => { toAmountTouched = true; });
  const category = h("select");
  const date = h("input", { type: "date", value: tx?.date || defaults.date || todayStr() });
  const comment = h("input", { type: "text", placeholder: "Необов'язково", maxlength: 200, value: tx?.comment || defaults.comment || "" });

  const accById = (id) => state.accounts.find((a) => a.id === id);

  let catType = null;
  const fillCategories = () => {
    const keep = catType === type;
    catType = type;
    const list = type === "income" ? incomeCategories(state.settings) : expenseCategories(state.settings);
    const current = keep && category.value && category.value !== "__new" ? category.value
      : (tx?.category && tx.type === type ? tx.category : (defaults.category && list.includes(defaults.category) ? defaults.category : ""));
    const opts = [...list];
    if (current && !opts.includes(current)) opts.unshift(current); // категорія, якої вже немає в списку
    category.innerHTML = "";
    opts.forEach((c) => category.append(h("option", { value: c, selected: c === current ? true : null }, c)));
    category.append(h("option", { value: "__new" }, "＋ Нова категорія…"));
  };
  category.addEventListener("change", async () => {
    if (category.value !== "__new") return;
    const name = (window.prompt("Назва нової категорії (можна з емодзі):") || "").trim();
    if (name) { await saveCustomCategory(name, type === "income" ? "income" : "expense"); }
    fillCategories();
    if (name && ![...category.options].some((o) => o.value === name)) category.prepend(h("option", { value: name }, name));
    if (name) category.value = name; else category.selectedIndex = 0;
  });

  // Автоматично рахуємо суму зарахування для переказу між різними валютами.
  const recalcTo = () => {
    const from = accById(account.value), to = accById(toAccount.value);
    const same = from?.currency === to?.currency;
    toAmountField.style.display = type === "transfer" && !same ? "" : "none";
    toAmountField.querySelector("span").textContent = `Сума зарахування (${to?.currency || ""})`;
    if (!same && !toAmountTouched) {
      const a = parseAmount(amount.value);
      const v = a > 0 ? convert(a, from.currency, to.currency) : null;
      toAmount.value = v != null ? fmtNum(v) : "";
    }
  };
  const updateCur = () => { amountCur.textContent = accById(account.value)?.currency || ""; };

  const catField = field("Категорія", category);
  const toAccField = field("На рахунок", toAccount);
  const toAmountField = field("Сума зарахування", toAmount, "Курс підставлено автоматично — виправ, якщо банк зарахував іншу суму");

  const typeBtns = h("div", { class: "seg" }, Object.entries(TYPES).map(([k, label]) =>
    h("button", { type: "button", "data-t": k, onclick: () => { type = k; syncType(); } }, label)));
  const syncType = () => {
    typeBtns.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === type));
    typeBtns.dataset.type = type;
    catField.style.display = type === "transfer" ? "none" : "";
    toAccField.style.display = type === "transfer" ? "" : "none";
    accField.querySelector("span").textContent = type === "transfer" ? "З рахунку" : "Рахунок";
    fillCategories(); recalcTo();
  };
  const accField = field("Рахунок", account);
  account.addEventListener("change", () => {
    if (toAccount.value === account.value) { toAccount.value = state.accounts.find((a) => a.id !== account.value)?.id || ""; toAmountTouched = false; }
    updateCur(); recalcTo();
  });
  toAccount.addEventListener("change", () => { toAmountTouched = false; recalcTo(); });
  amount.addEventListener("input", recalcTo);

  const error = h("p", { class: "error" });
  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    const a = parseAmount(amount.value);
    if (!(a > 0)) { error.textContent = "Вкажи суму більше нуля"; return; }
    if (!date.value) { error.textContent = "Вкажи дату"; return; }
    const data = {
      type, amount: Math.round(a * 100) / 100, accountId: account.value, date: date.value,
      comment: comment.value.trim(), updatedAt: fs.serverTimestamp(),
      category: type === "transfer" ? null : category.value,
      toAccountId: null, toAmount: null
    };
    if (type === "transfer") {
      if (toAccount.value === account.value) { error.textContent = "Обери різні рахунки для переказу"; return; }
      data.toAccountId = toAccount.value;
      const from = accById(account.value), to = accById(toAccount.value);
      if (from.currency === to.currency) data.toAmount = data.amount;
      else {
        const ta = parseAmount(toAmount.value);
        if (!(ta > 0)) { error.textContent = "Вкажи суму зарахування"; return; }
        data.toAmount = Math.round(ta * 100) / 100;
      }
    }
    data.members = txMembers(data.accountId, data.toAccountId);
    save.disabled = true;
    try {
      if (isNew) {
        await fs.addDoc(fs.collection(db, "transactions"), {
          ...data, createdBy: state.user.uid, createdByName: state.user.name, createdByEmail: state.user.email,
          createdAt: fs.serverTimestamp(), source: "manual"
        });
      } else {
        await fs.updateDoc(fs.doc(db, "transactions", tx.id), data);
      }
      localStorage.setItem(LAST_ACC, account.value);
      close(); toast(isNew ? "Додано" : "Збережено");
    } catch (e) {
      console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false;
    }
  } }, isNew ? "Додати" : "Зберегти");

  const del = isNew ? null : h("button", { class: "btn danger big", onclick: async () => {
    if (!confirmBox("Видалити цю операцію?")) return;
    try { await fs.deleteDoc(fs.doc(db, "transactions", tx.id)); close(); toast("Операцію видалено"); }
    catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, "Видалити операцію");

  const close = sheet(isNew ? "Нова операція" : "Операція", [
    defaults.note ? h("p", { class: "scan-note" }, defaults.note) : null,
    typeBtns,
    h("label", { class: "amount-row" }, amount, amountCur),
    accField, toAccField, toAmountField, catField,
    field("Дата", date),
    field("Коментар", comment),
    !isNew ? h("p", { class: "muted small" }, "Додав(ла): " + (tx.createdByName || tx.createdByEmail || "—")) : null,
    error, save, del
  ]);
  updateCur(); syncType();
  if (isNew && !defaults.amount) setTimeout(() => amount.focus(), 250);
}

// Меню кнопки «Додати витрату»: сканувати чек, зі скріншота, вручну.
export function openAddMenu() {
  if (!state.accounts.length) { toast("Спершу створи рахунок у розділі «Рахунки»"); location.hash = "#/accounts"; return; }
  const pick = (kind) => {
    const input = h("input", { type: "file", accept: "image/*", style: "display:none" });
    if (kind === "camera") input.setAttribute("capture", "environment");
    input.addEventListener("change", () => { const f = input.files?.[0]; input.remove(); if (f) { close(); runScan(f, kind); } });
    document.body.append(input);
    input.click();
  };
  const item = (icon, title, sub, onclick) => h("button", { class: "menu-item", onclick },
    h("span", { class: "menu-icon" }, icon), h("span", { class: "row-main" }, h("b", {}, title), h("small", { class: "muted" }, sub)));
  const close = sheet("Додати витрату", [
    item("📷", "Сканувати чек", "Сфотографуй паперовий чек камерою", () => pick("camera")),
    item("🖼️", "Зі скріншота", "Вибери скріншот з банку, SMS або інтернет-магазину", () => pick("screenshot")),
    item("✍️", "Ввести вручну", "Звичайна форма", () => { close(); openOpEditor(null, { type: "expense" }); })
  ]);
}

async function runScan(file, kind) {
  const closeWait = sheet("Розпізнаю…", [h("div", { class: "spinner" }), h("p", { class: "muted center" }, "Зазвичай це займає кілька секунд")]);
  try {
    const { recognize } = await import("../scan.js");
    const r = await recognize(file, kind);
    closeWait();
    const last = state.accounts.find((a) => a.id === localStorage.getItem(LAST_ACC));
    let accountId = last?.id;
    if (r.currency && last?.currency !== r.currency) accountId = state.accounts.find((a) => a.currency === r.currency)?.id || accountId;
    // Якщо на чеку видно останні 4 цифри картки — обираємо рахунок з цією карткою.
    const last4 = String(r.cardLast4 || "").replace(/\D/g, "").slice(-4);
    const byCard = last4.length === 4 ? state.accounts.find((a) => (a.cardMask || "").replace(/\D/g, "").endsWith(last4)) : null;
    if (byCard) accountId = byCard.id;
    const comment = r.comment || r.merchant || "";
    openOpEditor(null, {
      type: r.type === "income" ? "income" : "expense",
      amount: typeof r.amount === "number" && r.amount > 0 ? r.amount : undefined,
      date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") ? r.date : undefined,
      category: r.category, comment, accountId,
      note: r.amount ? "✨ Розпізнано автоматично — перевір дані й натисни «Додати»."
        + (byCard ? ` Рахунок обрано за карткою •••• ${last4}.` : last4.length === 4 ? ` Картку •••• ${last4} не знайдено серед рахунків.` : "") + (r.currency && !state.accounts.some((a) => a.id === accountId && a.currency === r.currency) ? ` Валюта на чеку: ${r.currency}.` : "")
        : "Суму не вдалося прочитати — впиши її вручну."
    });
  } catch (e) {
    closeWait();
    const { explainError } = await import("../scan.js").catch(() => ({ explainError: (x) => String(x) }));
    console.error(e);
    openOpEditor(null, { type: "expense", note: "⚠️ " + explainError(e) });
  }
}
