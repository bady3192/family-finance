// Спільний стан застосунку: хто увійшов, його налаштування, рахунки.
// Дані з Firestore приходять у реальному часі (onSnapshot), тож зміни дружини
// з'являються на твоєму телефоні одразу, і навпаки.
import { db, fs } from "./firebase.js";
import { setManualRates } from "./currency.js";

export const state = {
  user: null,          // { uid, email, name }
  settings: { baseCurrency: "PLN", customCategories: [], manualRates: {}, excludedAccounts: [] },
  accounts: [],
  accountsLoaded: false,
  transactions: [],     // усі операції, до яких є доступ (найновіші спочатку)
  transactionsLoaded: false
};

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => fn()); }

let unsubs = [];

export function startSync(user) {
  stopSync();
  state.user = { uid: user.uid, email: (user.email || "").toLowerCase(), name: user.displayName || user.email };

  const userRef = fs.doc(db, "users", user.uid);
  // Зберігаємо профіль (ім'я та email), щоб інші бачили, хто додав операцію.
  fs.setDoc(userRef, { email: state.user.email, name: state.user.name, lastSeen: fs.serverTimestamp() }, { merge: true });

  unsubs.push(fs.onSnapshot(userRef, (snap) => {
    const d = snap.data() || {};
    state.settings = {
      baseCurrency: d.baseCurrency || "PLN",
      customCategories: d.customCategories || [],
      manualRates: d.manualRates || {},
      excludedAccounts: d.excludedAccounts || [] // рахунки, які НЕ враховуються в загальному капіталі (для кожного користувача свої)
    };
    setManualRates(state.settings.manualRates);
    emit();
  }));

  const q = fs.query(fs.collection(db, "accounts"), fs.where("members", "array-contains", state.user.email));
  unsubs.push(fs.onSnapshot(q, (snap) => {
    state.accounts = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.name || "").localeCompare(b.name || "", "uk"));
    state.accountsLoaded = true;
    syncTxMembers();
    emit();
  }, (err) => { console.error(err); state.accountsLoaded = true; state.error = err.message; emit(); }));

  const tq = fs.query(fs.collection(db, "transactions"), fs.where("members", "array-contains", state.user.email));
  unsubs.push(fs.onSnapshot(tq, (snap) => {
    state.transactions = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || tsMillis(b.createdAt) - tsMillis(a.createdAt));
    state.transactionsLoaded = true;
    syncTxMembers();
    emit();
  }, (err) => { console.error(err); state.transactionsLoaded = true; state.error = err.message; emit(); }));
}

export function tsMillis(t) { return t && t.toMillis ? t.toMillis() : Date.now(); }

// Хто має бачити операцію: усі учасники її рахунку (і рахунку-отримувача для переказу).
export function txMembers(accountId, toAccountId) {
  const set = new Set([state.user.email]);
  for (const id of [accountId, toAccountId]) {
    const a = state.accounts.find((x) => x.id === id);
    (a?.members || []).forEach((m) => set.add(m));
  }
  return [...set];
}

// Коли до рахунку додали/прибрали людину — оновлюємо доступ до його старих операцій.
let syncing = false;
async function syncTxMembers() {
  if (syncing || !state.accountsLoaded || !state.transactionsLoaded) return;
  const fixes = [];
  for (const t of state.transactions) {
    const acc = state.accounts.find((a) => a.id === t.accountId);
    const to = t.toAccountId ? state.accounts.find((a) => a.id === t.toAccountId) : null;
    if (!acc || (t.toAccountId && !to)) continue; // не бачимо всіх рахунків — нехай виправить інший учасник
    const want = new Set([...(acc.members || []), ...(to?.members || [])]);
    const have = new Set(t.members || []);
    if (want.size === have.size && [...want].every((m) => have.has(m))) continue;
    if (!want.has(state.user.email)) continue;
    fixes.push([t.id, [...want]]);
  }
  if (!fixes.length) return;
  syncing = true;
  try {
    for (let i = 0; i < fixes.length; i += 400) {
      const batch = fs.writeBatch(db);
      fixes.slice(i, i + 400).forEach(([id, members]) => batch.update(fs.doc(db, "transactions", id), { members }));
      await batch.commit();
    }
  } catch (e) { console.warn("Не вдалося оновити доступ до операцій", e); }
  finally { syncing = false; }
}

export function stopSync() {
  unsubs.forEach((u) => u());
  unsubs = [];
  state.user = null;
  state.accounts = [];
  state.accountsLoaded = false;
  state.transactions = [];
  state.transactionsLoaded = false;
}

export function saveSettings(patch) {
  return fs.setDoc(fs.doc(db, "users", state.user.uid), patch, { merge: true });
}

// Як операція змінює баланс рахунку.
export function txEffect(t, accountId) {
  let v = 0;
  // Купівля/продаж паперів: гроші рухаються лише на грошовому рахунку,
  // вартість активу рахується як кількість × поточна ціна.
  if (t.type === "trade") return t.accountId === accountId ? (t.side === "sell" ? t.amount : -t.amount) : 0;
  if (t.accountId === accountId) v += t.type === "income" ? t.amount : -t.amount;
  if (t.type === "transfer" && t.toAccountId === accountId) v += (t.toAmount ?? t.amount);
  return v;
}

// Баланс рахунку = початковий баланс + усі операції.
// Для інвестицій, якщо вказано поточну вартість: вартість + операції, додані після її оновлення.
export function accountBalance(acc) {
  const manual = acc.type === "investment" && typeof acc.currentValue === "number";
  const since = manual ? tsMillis(acc.valueUpdatedAt) : 0;
  let bal = manual ? acc.currentValue : Number(acc.initialBalance) || 0;
  for (const t of state.transactions) {
    if (t.accountId !== acc.id && t.toAccountId !== acc.id) continue;
    if (manual && tsMillis(t.createdAt) <= since) continue;
    bal += txEffect(t, acc.id);
  }
  return Math.round(bal * 100) / 100;
}

// Картки рахунку: новий формат cards [{mask, label}], старий — одне поле cardMask.
export function accountCards(acc) {
  if (Array.isArray(acc?.cards)) return acc.cards.filter((c) => c?.mask);
  return acc?.cardMask ? [{ mask: acc.cardMask, label: "" }] : [];
}

export function isOwner(acc) { return acc.ownerId === state.user?.uid; }

// Примусово оновити екран (наприклад, коли завантажились курси валют).
export function notify() { emit(); }

// Чи враховується рахунок у загальному капіталі.
export function isIncluded(acc) { return !state.settings.excludedAccounts.includes(acc.id); }

export function setIncluded(acc, included) {
  const set = new Set(state.settings.excludedAccounts);
  if (included) set.delete(acc.id); else set.add(acc.id);
  return saveSettings({ excludedAccounts: [...set] });
}
