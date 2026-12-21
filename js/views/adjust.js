// Коригування поточного балансу рахунку.
// Користувач вводить фактичний баланс (як у банку), а застосунок записує операцію
// type "adjust" з різницею (amount може бути від'ємним). Так історія лишається повною,
// а статистика витрат і доходів коригування не враховує.
import { db, fs } from "../firebase.js";
import { state, accountBalance, txMembers, closedDeltas, applyClosedDeltas } from "../state.js";
import { h, money, sheet, field, select, parseAmount, toast, confirmBox } from "../ui.js";
import { todayStr } from "./op-editor.js";

const r2 = (n) => Math.round(n * 100) / 100;

// Чи можна коригувати рахунок: для інвестицій з поточною вартістю баланс задається ціною × кількість.
export function canAdjust(acc) {
  return !(acc.type === "investment" && typeof acc.currentValue === "number");
}

// acc — рахунок; якщо не передано, користувач обирає рахунок у вікні.
export function openAdjust(acc, onDone) {
  const LAST = "ff_last_account"; // той самий ключ, що й у редакторі операцій
  const list = state.accounts.filter(canAdjust);
  if (!list.length) { toast("Немає рахунків, баланс яких можна скоригувати"); return; }
  const accSel = select(list.map((a) => [a.id, `${a.name} · ${a.currency}`]),
    acc?.id || (list.some((a) => a.id === localStorage.getItem(LAST)) ? localStorage.getItem(LAST) : list[0].id));
  const cur = () => state.accounts.find((a) => a.id === accSel.value) || acc;
  const input = h("input", { type: "text", inputmode: "decimal", value: "" });
  const date = h("input", { type: "date", value: todayStr(), max: todayStr() });
  const comment = h("input", { type: "text", maxlength: 200, placeholder: "Напр., забув записати дрібні витрати" });
  const nowText = h("p", { class: "kv" }, h("span", { class: "muted" }, "Зараз у застосунку"), h("b", {}, ""));
  const inputField = field("", input, "Скільки насправді є на рахунку, наприклад як показує банк");
  const diffText = h("p", { class: "kv" }, h("span", { class: "muted" }, "Різниця"), h("b", {}, "—"));
  const error = h("p", { class: "error" });
  const showAcc = () => {
    const a = cur(), bal = accountBalance(a);
    nowText.querySelector("b").textContent = money(bal, a.currency);
    inputField.querySelector("span").textContent = `Фактичний баланс (${a.currency})`;
    input.placeholder = String(bal).replace(".", ",");
    showDiff();
  };
  accSel.addEventListener("change", showAcc);

  const diff = () => {
    const v = parseAmount(input.value);
    return Number.isFinite(v) ? r2(v - accountBalance(cur())) : NaN;
  };
  const showDiff = () => {
    const d = diff(), b = diffText.querySelector("b");
    b.className = d > 0 ? "pos" : d < 0 ? "neg" : "";
    b.textContent = !Number.isFinite(d) ? "—" : d === 0 ? "без змін" : (d > 0 ? "+" : "−") + money(Math.abs(d), cur().currency);
  };
  input.addEventListener("input", showDiff);

  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    if (!Number.isFinite(parseAmount(input.value))) { error.textContent = "Вкажи фактичний баланс"; return; }
    if (!date.value) { error.textContent = "Вкажи дату"; return; }
    const d = diff();
    if (d === 0) { error.textContent = "Баланс уже такий — коригувати нічого"; return; }
    const a = cur(), before = accountBalance(a);
    const data = {
      type: "adjust", amount: d, accountId: a.id, toAccountId: null, toAmount: null, category: null,
      date: date.value, comment: comment.value.trim(),
      prevBalance: before, newBalance: r2(before + d),
      members: txMembers(a.id, null),
      createdBy: state.user.uid, createdByName: state.user.name, createdByEmail: state.user.email,
      createdAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp(), source: "manual"
    };
    save.disabled = true;
    try {
      const batch = fs.writeBatch(db);
      batch.set(fs.doc(fs.collection(db, "transactions")), data);
      applyClosedDeltas(batch, closedDeltas(null, data));
      await batch.commit();
      close(); localStorage.setItem(LAST, a.id);
      toast("Баланс скориговано: " + money(data.newBalance, a.currency));
      if (onDone) onDone();
    } catch (e) {
      console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false;
    }
  } }, "Скоригувати");

  const close = sheet(acc ? "Коригування балансу: " + acc.name : "Коригування балансу", [
    acc ? null : field("Рахунок", accSel),
    nowText,
    inputField,
    diffText,
    field("Дата", date),
    field("Коментар (необов'язково)", comment),
    h("p", { class: "muted small" }, "Різниця запишеться окремою операцією «Коригування балансу». Вона не рахується як витрата чи дохід у статистиці."),
    error, save
  ]);
  showAcc();
  setTimeout(() => input.focus(), 50);
}

// Перегляд коригування з операцій: подробиці й видалення.
export function openAdjustView(t) {
  const acc = state.accounts.find((a) => a.id === t.accountId);
  const cur = acc?.currency || "";
  const error = h("p", { class: "error" });
  const del = h("button", { class: "btn danger big", onclick: async () => {
    if (!confirmBox(`Видалити це коригування? Баланс рахунку зміниться на ${adjustText(-t.amount, cur)}.`)) return;
    try {
      const batch = fs.writeBatch(db);
      batch.delete(fs.doc(db, "transactions", t.id));
      applyClosedDeltas(batch, closedDeltas(t, null));
      await batch.commit(); close(); toast("Коригування видалено");
    } catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, "Видалити коригування");
  const row = (k, v, cls) => h("p", { class: "kv" }, h("span", { class: "muted" }, k), h("b", { class: cls || null }, v));
  const close = sheet("Коригування балансу", [
    row("Рахунок", acc?.name || "—"),
    typeof t.prevBalance === "number" ? row("Було", money(t.prevBalance, cur)) : null,
    typeof t.newBalance === "number" ? row("Стало", money(t.newBalance, cur)) : null,
    row("Різниця", adjustText(t.amount, cur), t.amount < 0 ? "neg" : "pos"),
    row("Дата", t.date),
    t.comment ? row("Коментар", t.comment) : null,
    row("Додав(ла)", t.createdByName || t.createdByEmail || "—"),
    h("p", { class: "muted small" }, "Щоб змінити коригування, видали його і зроби нове."),
    error, del
  ]);
}

export function adjustText(amount, cur) {
  return (amount < 0 ? "−" : "+") + money(Math.abs(amount), cur);
}
