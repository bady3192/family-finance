// Купівля / продаж цінних паперів.
// Операція змінює кількість активу на інвестиційному рахунку
// і списує / зараховує гроші на звичайному рахунку (картка, готівка).
// Подарунок (side "gift"): папери отримано безкоштовно — кількість зростає,
// гроші ніде не списуються (amount 0, accountId = сам актив).
import { db, fs } from "../firebase.js";
import { state, txMembers, closedDeltas, applyClosedDeltas } from "../state.js";
import { convert } from "../currency.js";
import { h, sheet, field, select, parseAmount, toast, confirmBox, money, ACCOUNT_TYPES } from "../ui.js";
import { todayStr } from "./op-editor.js";

const r2 = (n) => Math.round(n * 100) / 100;
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const fmt = (n) => String(r2(n));

export function openTrade(defaults = {}) {
  const assets = state.accounts.filter((a) => a.type === "investment");
  const moneyAccs = state.accounts.filter((a) => a.type !== "investment");
  if (!assets.length) { toast("Спершу створи інвестиційний рахунок (актив) у розділі «Рахунки»"); location.hash = "#/accounts"; return; }
  if (!moneyAccs.length) { toast("Потрібен хоча б один звичайний рахунок для оплати"); location.hash = "#/accounts"; return; }

  let side = defaults.side || "buy";
  const asset = select(assets.map((a) => [a.id, `📈 ${a.name} (${a.currency})`]), defaults.assetId || assets[0].id);
  const qty = h("input", { type: "text", inputmode: "decimal", placeholder: "0" });
  const price = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00" });
  const fee = h("input", { type: "text", inputmode: "decimal", placeholder: "0" });
  const moneyAcc = select(moneyAccs.map((a) => [a.id, `${ACCOUNT_TYPES[a.type]?.icon || ""} ${a.name} (${a.currency})`]),
    moneyAccs.find((a) => a.currency === state.accounts.find((x) => x.id === asset.value)?.currency)?.id || moneyAccs[0].id);
  const moneyAmount = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00" });
  let moneyTouched = false;
  moneyAmount.addEventListener("input", () => { moneyTouched = true; });
  const date = h("input", { type: "date", value: todayStr() });
  const comment = h("input", { type: "text", placeholder: "Необов'язково", maxlength: 200 });
  const info = h("p", { class: "inv-summary" });
  const byId = (id) => state.accounts.find((a) => a.id === id);

  const moneyField = field("Сума на рахунку", moneyAmount, "Курс підставлено автоматично — виправ, якщо банк списав іншу суму");
  const recalc = () => {
    const a = byId(asset.value), m = byId(moneyAcc.value);
    const q = parseAmount(qty.value), p = parseAmount(price.value), f = parseAmount(fee.value) || 0;
    const gift = side === "gift";
    const total = q > 0 && p > 0 ? q * p + (gift ? 0 : side === "buy" ? f : -f) : null;
    const same = a.currency === m.currency;
    moneyField.style.display = same || gift ? "none" : "";
    moneyField.querySelector("span").textContent = `${side === "buy" ? "Списано з рахунку" : "Зараховано на рахунок"} (${m.currency})`;
    if (!same && !moneyTouched) {
      const v = total != null ? convert(total, a.currency, m.currency) : null;
      moneyAmount.value = v != null ? fmt(v) : "";
    }
    const have = Number(a.quantity) || 0;
    info.textContent = [
      `Зараз у тебе: ${have} шт`,
      total != null ? `${gift ? "Вартість подарунка" : side === "buy" ? "До сплати" : "Отримаєш"}: ${money(total, a.currency)}` : null,
      q > 0 ? `Після операції: ${r6(side === "sell" ? have - q : have + q)} шт` : null
    ].filter(Boolean).join(" · ");
  };

  const seg = h("div", { class: "seg" },
    h("button", { type: "button", "data-t": "buy", onclick: () => { side = "buy"; sync(); } }, "Купівля"),
    h("button", { type: "button", "data-t": "sell", onclick: () => { side = "sell"; sync(); } }, "Продаж"),
    h("button", { type: "button", "data-t": "gift", onclick: () => { side = "gift"; sync(); } }, "Подарунок"));
  const moneyLabel = field("Оплата з рахунку", moneyAcc);
  const feeField = field("Комісія брокера (необов'язково)", fee);
  const giftHint = h("p", { class: "muted small" }, "Папери, які тобі подарували: кількість зросте, вартість додасться до загального капіталу, а гроші ні з якого рахунку не спишуться. Ціна — скільки коштує 1 шт. на день отримання.");
  const sync = () => {
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === side));
    seg.dataset.type = side === "buy" ? "expense" : "income";
    moneyLabel.querySelector("span").textContent = side === "buy" ? "Оплата з рахунку" : "Гроші на рахунок";
    const gift = side === "gift";
    moneyLabel.style.display = feeField.style.display = gift ? "none" : "";
    giftHint.style.display = gift ? "" : "none";
    recalc();
  };
  [qty, price, fee].forEach((i) => i.addEventListener("input", recalc));
  asset.addEventListener("change", () => {
    const a = byId(asset.value);
    if (a.currentPrice && !price.value) price.value = fmt(a.currentPrice);
    moneyTouched = false; recalc();
  });
  moneyAcc.addEventListener("change", () => { moneyTouched = false; recalc(); });
  if (byId(asset.value).currentPrice) price.value = fmt(byId(asset.value).currentPrice);

  const error = h("p", { class: "error" });
  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    const gift = side === "gift";
    const a = byId(asset.value), m = gift ? a : byId(moneyAcc.value);
    const q = parseAmount(qty.value), p = parseAmount(price.value), f = gift ? 0 : parseAmount(fee.value) || 0;
    if (!(q > 0)) { error.textContent = "Вкажи кількість"; return; }
    if (!(p > 0)) { error.textContent = "Вкажи ціну за 1 шт."; return; }
    if (f < 0) { error.textContent = "Комісія не може бути від'ємною"; return; }
    const have = Number(a.quantity) || 0;
    if (side === "sell" && q > have + 1e-9) { error.textContent = `Не можна продати більше, ніж є (${have} шт)`; return; }
    const total = r2(q * p + (side === "buy" ? f : -f));
    let moneySum = gift ? 0 : total;
    if (!gift && a.currency !== m.currency) {
      moneySum = parseAmount(moneyAmount.value);
      if (!(moneySum > 0)) { error.textContent = "Вкажи суму на рахунку"; return; }
      moneySum = r2(moneySum);
    }

    // Нові дані активу: кількість, середня ціна купівлі, поточна ціна.
    const sp = Number(a.startPrice) || 0;
    // Подарунок рахуємо за ціною на день отримання (як купівлю без комісії),
    // щоб прибуток показував лише зміну ціни після отримання.
    const newQty = r6(side === "sell" ? have - q : have + q);
    const newStart = side === "sell" ? sp : r6((sp * have + q * p + f) / newQty);
    const accUpdate = {
      quantity: newQty, startPrice: newStart, initialBalance: r2(newStart * newQty),
      currentPrice: p, priceUpdatedAt: fs.serverTimestamp(),
      currentValue: r2(newQty * p), valueUpdatedAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp()
    };

    const batch = fs.writeBatch(db);
    const txData = {
      type: "trade", side, amount: moneySum, accountId: m.id, toAccountId: a.id,
      quantity: q, price: p, fee: f, tradeAmount: total, tradeCurrency: a.currency,
      prevStartPrice: sp,
      category: null, toAmount: null, date: date.value || todayStr(), comment: comment.value.trim(),
      members: txMembers(m.id, a.id),
      createdBy: state.user.uid, createdByName: state.user.name, createdByEmail: state.user.email,
      createdAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp(), source: "manual"
    };
    batch.set(fs.doc(fs.collection(db, "transactions")), txData);
    batch.update(fs.doc(db, "accounts", a.id), accUpdate);
    applyClosedDeltas(batch, closedDeltas(null, txData));
    save.disabled = true;
    try { await batch.commit(); close(); toast(gift ? "Подарунок записано" : side === "buy" ? "Купівлю записано" : "Продаж записано"); }
    catch (e) { console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false; }
  } }, "Записати");

  const close = sheet("Купівля / продаж", [
    seg, giftHint,
    field("Актив", asset),
    h("div", { class: "grid2" }, field("Кількість", qty), field("Ціна за 1 шт.", price)),
    feeField,
    moneyLabel, moneyField,
    field("Дата", date),
    field("Коментар", comment),
    info, error, save
  ]);
  sync();
}

// Перегляд і видалення угоди (зміна кількості відкочується назад).
export function openTradeView(t) {
  const a = state.accounts.find((x) => x.id === t.toAccountId);
  const m = state.accounts.find((x) => x.id === t.accountId);
  const error = h("p", { class: "error" });
  const del = h("button", { class: "btn danger big", onclick: async () => {
    if (!confirmBox("Видалити цей запис? Кількість активу повернеться до попередньої.")) return;
    const batch = fs.writeBatch(db);
    batch.delete(fs.doc(db, "transactions", t.id));
    applyClosedDeltas(batch, closedDeltas(t, null));
    if (a) {
      const have = Number(a.quantity) || 0;
      const q = r6(t.side === "sell" ? have + t.quantity : have - t.quantity);
      const sp = t.side === "sell" ? a.startPrice : (t.prevStartPrice ?? a.startPrice);
      const cp = Number(a.currentPrice) || 0;
      batch.update(fs.doc(db, "accounts", a.id), {
        quantity: Math.max(0, q), startPrice: sp, initialBalance: r2(sp * Math.max(0, q)),
        currentValue: r2(Math.max(0, q) * cp), valueUpdatedAt: fs.serverTimestamp(), updatedAt: fs.serverTimestamp()
      });
    }
    try { await batch.commit(); close(); toast("Угоду видалено"); }
    catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, "Видалити угоду");
  const row = (k, v) => h("p", { class: "kv" }, h("span", { class: "muted" }, k), h("b", {}, v));
  const gift = t.side === "gift";
  const close = sheet(gift ? "Подарунок" : t.side === "buy" ? "Купівля" : "Продаж", [
    row("Актив", a?.name || "—"),
    row("Кількість", `${t.quantity} шт × ${money(t.price, t.tradeCurrency)}`),
    t.fee ? row("Комісія", money(t.fee, t.tradeCurrency)) : null,
    gift ? row("Вартість", money(t.tradeAmount, t.tradeCurrency) + " (гроші не списувались)")
      : row(t.side === "buy" ? "Списано" : "Зараховано", `${money(t.amount, m?.currency || "")} (${m?.name || "—"})`),
    row("Дата", t.date),
    t.comment ? row("Коментар", t.comment) : null,
    row("Додав(ла)", t.createdByName || t.createdByEmail || "—"),
    h("p", { class: "muted small" }, "Щоб змінити угоду, видали її і запиши заново."),
    error, del
  ]);
}
