// Вікно додавання / редагування операції (витрата, дохід, переказ).
import { db, fs } from "../firebase.js";
import { state, txMembers, accountBalance, accountCards, closedDeltas, applyClosedDeltas } from "../state.js";
import { convert } from "../currency.js";
import { expenseCategories, incomeCategories, saveCustomCategory } from "../categories.js";
import { h, sheet, field, select, parseAmount, toast, money, confirmBox, ACCOUNT_TYPES, CURRENCIES } from "../ui.js";

const LAST_ACC = "ff_last_account";
const TYPES = { expense: "Витрата", income: "Дохід", transfer: "Переказ" };

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtNum(n) { return String(Math.round(n * 100) / 100); }

// Список покупок у витраті: рядки «назва + ціна» (ціна необов'язкова).
// onUseSum(сума) — підставити суму списку в загальну суму витрати.
function itemsEditor(initial, onUseSum) {
  const rows = [];
  const box = h("div", { class: "items" });
  const totalText = h("span", { class: "muted" });
  const useBtn = h("button", { type: "button", class: "link-btn", onclick: () => onUseSum(sum()) }, "Підставити в суму");
  const total = h("div", { class: "items-total" }, totalText, useBtn);
  let currency = "", mainAmount = NaN;

  const sum = () => Math.round(rows.reduce((s, r) => s + (parseAmount(r.price.value) || 0), 0) * 100) / 100;
  const refresh = () => {
    const v = sum();
    total.style.display = rows.some((r) => r.price.value.trim()) ? "" : "none";
    totalText.textContent = "Разом за списком: " + money(v, currency);
    useBtn.style.display = v > 0 && v !== mainAmount ? "" : "none";
  };
  const addRow = (item = {}, after = null) => {
    const name = h("input", { type: "text", placeholder: "Назва", maxlength: 100, enterkeyhint: "next", "aria-label": "Назва позиції", value: item.name || "" });
    const price = h("input", { type: "text", inputmode: "decimal", placeholder: "Ціна", enterkeyhint: "next", "aria-label": "Ціна позиції", class: "item-price",
      value: typeof item.price === "number" ? fmtNum(item.price) : "" });
    const row = { name, price };
    row.el = h("div", { class: "item-row" }, name, price,
      h("button", { type: "button", class: "icon-btn", "aria-label": "Прибрати позицію", onclick: () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); refresh(); } }, "✕"));
    price.addEventListener("input", refresh);
    // Enter: з назви — до ціни, з ціни — до наступного рядка.
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); price.focus(); } });
    price.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      (rows[rows.indexOf(row) + 1] || addRow({}, row)).name.focus();
    });
    if (after) { rows.splice(rows.indexOf(after) + 1, 0, row); after.el.after(row.el); } else { rows.push(row); box.append(row.el); }
    return row;
  };
  (initial || []).forEach((i) => addRow(i));
  refresh();

  const el = h("div", { class: "field" }, h("span", {}, "Список"), box, total,
    h("button", { type: "button", class: "btn item-add", onclick: () => addRow().name.focus() }, "＋ Додати позицію"));
  return {
    el,
    setContext: (cur, amount) => { currency = cur; mainAmount = amount; refresh(); },
    // Повертає { items } або { error }; порожні рядки пропускаємо.
    read: () => {
      const items = [];
      for (const r of rows) {
        const name = r.name.value.trim(), raw = r.price.value.trim();
        if (!name && !raw) continue;
        if (!name) return { error: "У списку є ціна без назви — впиши назву" };
        const price = raw ? parseAmount(raw) : null;
        if (Number.isNaN(price)) return { error: `Перевір ціну для «${name}» у списку` };
        items.push({ name, price: price === null ? null : Math.round(price * 100) / 100 });
      }
      return { items };
    }
  };
}

export function openOpEditor(tx = null, defaults = {}) {
  if (!state.accounts.length) { toast("Спершу створи рахунок у розділі «Рахунки»"); location.hash = "#/accounts"; return; }
  const isNew = !tx;
  if (!isNew && [tx.accountId, tx.toAccountId].some((id) => id && !state.accounts.some((a) => a.id === id))) {
    // Операція з рахунком, до якого немає доступу (напр. переказ з особистого рахунку дружини).
    sheet("Операція", [h("p", {}, "Цю операцію додали з рахунку, до якого в тебе немає доступу, тому змінити її може лише його власник."),
      h("p", { class: "muted small" }, "Додав(ла): " + (tx.createdByName || tx.createdByEmail || "—"))]);
    return;
  }
  if ((tx?.type || defaults.type) === "transfer" && isNew && state.accounts.length < 2) {
    toast("Для переказу потрібно щонайменше 2 рахунки"); location.hash = "#/accounts"; return;
  }
  let type = tx?.type || defaults.type || "expense";
  const accOptions = state.accounts.map((a) => [a.id, `${ACCOUNT_TYPES[a.type]?.icon || ""} ${a.name} (${a.currency})`]);
  const lastAcc = state.accounts.some((a) => a.id === localStorage.getItem(LAST_ACC)) ? localStorage.getItem(LAST_ACC) : state.accounts[0].id;

  const amount = h("input", { type: "text", inputmode: "decimal", class: "amount-input", placeholder: "0,00", value: tx ? fmtNum(tx.origAmount ?? tx.amount) : (defaults.amount ? fmtNum(defaults.amount) : "") });
  // Валюта покупки: можна платити в EUR з рахунку в PLN — тоді вказуємо і суму списання.
  const amountCur = select(CURRENCIES.map((c) => [c, c]), tx?.origCurrency || defaults.currency || "");
  amountCur.classList.add("amount-cur");
  const accAmount = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00", value: tx?.origCurrency ? fmtNum(tx.amount) : "" });
  let accAmountTouched = !!tx?.origCurrency;
  accAmount.addEventListener("input", () => { accAmountTouched = true; });
  const account = select(accOptions, tx?.accountId || defaults.accountId || lastAcc);
  const toAccount = select(accOptions, tx?.toAccountId || state.accounts.find((a) => a.id !== account.value)?.id);
  const toAmount = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00", value: tx?.toAmount != null ? fmtNum(tx.toAmount) : "" });
  let toAmountTouched = !!tx;
  toAmount.addEventListener("input", () => { toAmountTouched = true; });
  const category = h("select");
  const date = h("input", { type: "date", value: tx?.date || defaults.date || todayStr() });
  const comment = h("input", { type: "text", placeholder: "Необов'язково", maxlength: 200, value: tx?.comment || defaults.comment || "" });

  const list = itemsEditor(tx?.items, (v) => { amount.value = fmtNum(v); amount.dispatchEvent(new Event("input")); });
  const syncList = () => list.setContext(amountCur.value, parseAmount(amount.value));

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
  let prevAccCur = null;
  const updateCur = () => {
    const ac = accById(account.value)?.currency || "";
    // Якщо валюта збігалась з валютою старого рахунку — переходимо на валюту нового.
    if (!amountCur.value || amountCur.value === prevAccCur || type === "transfer") amountCur.value = ac;
    prevAccCur = ac;
    amountCur.disabled = type === "transfer";
    recalcAlt();
  };
  // Два варіанти: автоматичний курс (НБП) або точна сума, яку списав банк.
  let rateMode = tx?.origCurrency ? "manual" : "auto";
  const rateHint = h("small", { class: "muted" });
  const modeSeg = h("div", { class: "seg small" },
    [["auto", "Курс з інтернету"], ["manual", "Точна сума з банку"]].map(([k, l]) =>
      h("button", { type: "button", "data-m": k, onclick: () => { rateMode = k; if (k === "auto") accAmountTouched = false; recalcAlt(); } }, l)));
  const accAmountField = h("div", { class: "field" }, h("span", {}, "Списано з рахунку"), modeSeg, accAmount, rateHint);
  const isAlt = () => type !== "transfer" && amountCur.value !== accById(account.value)?.currency;
  const recalcAlt = () => {
    const ac = accById(account.value)?.currency;
    accAmountField.style.display = isAlt() ? "" : "none";
    syncList();
    accAmountField.querySelector("span").textContent = `${type === "income" ? "Зараховано на рахунок" : "Списано з рахунку"} (${ac})`;
    modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.m === rateMode));
    accAmount.readOnly = rateMode === "auto";
    const rate = convert(1, amountCur.value, ac);
    if (isAlt() && rateMode === "auto") {
      const a = parseAmount(amount.value);
      const v = a > 0 ? convert(a, amountCur.value, ac) : null;
      accAmount.value = v != null ? fmtNum(v) : "";
    }
    if (isAlt() && rateMode === "manual" && !accAmountTouched && !accAmount.value) {
      const a = parseAmount(amount.value);
      const v = a > 0 ? convert(a, amountCur.value, ac) : null;
      accAmount.value = v != null ? fmtNum(v) : "";
    }
    rateHint.textContent = rateMode === "auto"
      ? (rate ? `Курс НБП: 1 ${amountCur.value} = ${rate.toFixed(4)} ${ac}` : "Курс ще завантажується…")
      : "Впиши суму, яку банк фактично списав (видно у виписці чи SMS)";
  };
  amountCur.addEventListener("change", () => { accAmountTouched = false; recalcAlt(); });
  amount.addEventListener("input", () => recalcAlt());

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
    list.el.style.display = type === "expense" ? "" : "none";
    accField.querySelector("span").textContent = type === "transfer" ? "З рахунку" : "Рахунок";
    fillCategories(); recalcTo(); updateCur();
  };
  const accField = field("Рахунок", account);
  account.addEventListener("change", () => {
    if (toAccount.value === account.value) { toAccount.value = state.accounts.find((a) => a.id !== account.value)?.id || ""; toAmountTouched = false; }
    accAmountTouched = false; updateCur(); recalcTo();
  });
  toAccount.addEventListener("change", () => { toAmountTouched = false; recalcTo(); });
  amount.addEventListener("input", recalcTo);

  const error = h("p", { class: "error" });
  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    const a = parseAmount(amount.value);
    if (!(a > 0)) { error.textContent = "Вкажи суму більше нуля"; return; }
    if (!date.value) { error.textContent = "Вкажи дату"; return; }
    const { items, error: listError } = type === "expense" ? list.read() : { items: [] };
    if (listError) { error.textContent = listError; return; }
    let accSum = a, orig = { origAmount: null, origCurrency: null };
    if (isAlt()) {
      accSum = parseAmount(accAmount.value);
      if (!(accSum > 0)) { error.textContent = "Вкажи суму, яку списали з рахунку"; return; }
      orig = { origAmount: Math.round(a * 100) / 100, origCurrency: amountCur.value };
    }
    const data = {
      ...orig,
      type, amount: Math.round(accSum * 100) / 100, accountId: account.value, date: date.value,
      comment: comment.value.trim(), items, updatedAt: fs.serverTimestamp(),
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
      const batch = fs.writeBatch(db);
      if (isNew) {
        batch.set(fs.doc(fs.collection(db, "transactions")), {
          ...data, createdBy: state.user.uid, createdByName: state.user.name, createdByEmail: state.user.email,
          createdAt: fs.serverTimestamp(), source: "manual"
        });
      } else {
        batch.update(fs.doc(db, "transactions", tx.id), data);
      }
      // Оплата запланованого платежу: у тій самій операції позначаємо його сплаченим.
      if (isNew && defaults.onBatch) defaults.onBatch(batch, data);
      // Операція зі старою датою змінює підсумок старих операцій рахунку.
      applyClosedDeltas(batch, closedDeltas(tx, data));
      await batch.commit();
      localStorage.setItem(LAST_ACC, account.value);
      close(); toast(defaults.savedText || (isNew ? "Додано" : "Збережено"));
    } catch (e) {
      console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false;
    }
  } }, isNew ? "Додати" : "Зберегти");

  const del = isNew ? null : h("button", { class: "btn danger big", onclick: async () => {
    if (!confirmBox("Видалити цю операцію?")) return;
    try {
      const batch = fs.writeBatch(db);
      batch.delete(fs.doc(db, "transactions", tx.id));
      applyClosedDeltas(batch, closedDeltas(tx, null));
      await batch.commit(); close(); toast("Операцію видалено");
    }
    catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, "Видалити операцію");

  const close = sheet(isNew ? (defaults.type === "transfer" ? "Переказ між рахунками" : "Нова операція") : "Операція", [
    defaults.note ? h("p", { class: "scan-note" }, defaults.note) : null,
    typeBtns,
    h("label", { class: "amount-row" }, amount, amountCur),
    accAmountField,
    accField, toAccField, toAmountField, catField,
    field("Дата", date),
    list.el,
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
    item("✍️", "Ввести вручну", "Звичайна форма", () => { close(); openOpEditor(null, { type: "expense" }); }),
    item("🔁", "Переказ між рахунками", "Зокрема між різними валютами", () => { close(); openOpEditor(null, { type: "transfer" }); })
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
    const byCard = last4.length === 4 ? state.accounts.filter((a) => accountCards(a).some((c) => c.mask.replace(/\D/g, "").endsWith(last4))) : [];
    const open = (accId, cardNote) => openOpEditor(null, {
      type: r.type === "income" ? "income" : "expense",
      amount: typeof r.amount === "number" && r.amount > 0 ? r.amount : undefined,
      date: /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") ? r.date : undefined,
      category: r.category, comment: r.comment || r.merchant || "", accountId: accId,
      currency: ["PLN", "UAH", "USD", "EUR"].includes(r.currency) ? r.currency : undefined,
      note: r.amount ? "✨ Розпізнано автоматично — перевір дані й натисни «Додати»." + cardNote
        + (r.currency && !state.accounts.some((a) => a.id === accId && a.currency === r.currency) ? ` Чек у ${r.currency} — перевір суму списання з рахунку.` : "")
        : "Суму не вдалося прочитати — впиши її вручну."
    });
    if (byCard.length === 1) open(byCard[0].id, ` Рахунок обрано за карткою •••• ${last4}.`);
    else if (byCard.length > 1) chooseCardAccount(byCard, last4, r.currency, (id) => open(id, ""));
    else open(accountId, last4.length === 4 ? ` Картку •••• ${last4} не знайдено серед рахунків.` : "");
  } catch (e) {
    closeWait();
    const { explainError } = await import("../scan.js").catch(() => ({ explainError: (x) => String(x) }));
    console.error(e);
    openOpEditor(null, { type: "expense", note: "⚠️ " + explainError(e) });
  }
}

// Одна картка прив'язана до кількох рахунків (напр. EUR і PLN) — питаємо, який саме.
function chooseCardAccount(accs, last4, currency, done) {
  // Рахунок у валюті чека — першим і з позначкою.
  const sorted = [...accs].sort((a, b) => (b.currency === currency) - (a.currency === currency));
  const close = sheet("Який рахунок?", [
    h("p", { class: "muted" }, `Картка •••• ${last4} прив'язана до кількох рахунків. Обери, з якого списали гроші`
      + (currency ? ` (на чеку валюта ${currency}).` : ".")),
    ...sorted.map((a) => h("button", { class: "menu-item", onclick: () => { close(); done(a.id); } },
      h("span", { class: "menu-icon" }, ACCOUNT_TYPES[a.type]?.icon || "💳"),
      h("span", { class: "row-main" },
        h("b", {}, `${a.name} (${a.currency})`),
        h("small", { class: "muted" }, a.currency === currency ? "⭐ Збігається з валютою чека · " + money(accountBalance(a), a.currency) : money(accountBalance(a), a.currency)))))
  ]);
}
