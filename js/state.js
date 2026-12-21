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
  transactions: [],     // операції за останні місяці (з windowStart), найновіші спочатку
  transactionsLoaded: false,
  olderTx: [],          // старіші операції — довантажуються, лише коли їх треба показати
  historyLoading: false,
  needsIndex: false,    // у Firebase ще не створено індекс — тоді вантажимо все, як раніше
  plans: [],            // заплановані платежі та підписки
  plansLoaded: false,
  plansError: null      // напр., правила Firebase ще не оновлено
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
    listenTx();
    afterLoad();
    syncPlanMembers();
    emit();
  }, (err) => { console.error(err); state.accountsLoaded = true; state.error = err.message; emit(); }));

  // Заплановані платежі та підписки — спільні з усіма, хто має доступ до рахунку.
  const pq = fs.query(fs.collection(db, "plans"), fs.where("members", "array-contains", state.user.email));
  unsubs.push(fs.onSnapshot(pq, (snap) => {
    state.plans = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.nextDate || "").localeCompare(b.nextDate || ""));
    state.plansLoaded = true; state.plansError = null;
    syncPlanMembers();
    emit();
  }, (err) => {
    console.warn("Заплановані платежі недоступні", err);
    state.plansLoaded = true;
    state.plansError = err.code === "permission-denied" ? "rules" : err.message;
    emit();
  }));
}

// Коли до рахунку додали/прибрали людину — оновлюємо доступ до його запланованих платежів.
let planSyncing = false;
async function syncPlanMembers() {
  if (planSyncing || !state.accountsLoaded || !state.plansLoaded) return;
  const fixes = [];
  for (const p of state.plans) {
    const acc = state.accounts.find((a) => a.id === p.accountId);
    if (!acc || !(acc.members || []).includes(state.user.email)) continue;
    const want = [...(acc.members || [])].sort().join(",");
    if ((p.members || []).slice().sort().join(",") !== want) fixes.push([p.id, acc.members]);
  }
  if (!fixes.length) return;
  planSyncing = true;
  try {
    const batch = fs.writeBatch(db);
    fixes.forEach(([id, members]) => batch.update(fs.doc(db, "plans", id), { members }));
    await batch.commit();
  } catch (e) { console.warn("Не вдалося оновити доступ до запланованих платежів", e); }
  finally { planSyncing = false; }
}

// ── Завантаження операцій лише за останні місяці ──────────────────────────
// Старші операції не вантажаться щоразу: їхній підсумок зберігається в самому рахунку
// (closedSum — сума всіх операцій з датою раніше closedBefore). Так баланс точний,
// а Firebase читає набагато менше документів.
let txUnsub = null, txStart = null;
let histUnsub = null, histFrom = null;

const pad2 = (n) => String(n).padStart(2, "0");
// Перший день попереднього місяця — з цієї дати операції вантажаться завжди.
export function cutoffDate() {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-01`;
}
// З якої дати вантажити: не пізніше, ніж «закрито» кожен рахунок.
function windowStart() {
  if (state.needsIndex) return "";
  let start = cutoffDate();
  for (const a of state.accounts) { const c = a.closedBefore || ""; if (c < start) start = c; }
  return start;
}
export function loadedFrom() { return txStart ?? ""; }

function listenTx() {
  const start = windowStart();
  if (start === txStart) return;
  txStart = start;
  if (txUnsub) txUnsub();
  stopHistory();
  const cons = [fs.where("members", "array-contains", state.user.email)];
  if (start) cons.push(fs.where("date", ">=", start));
  txUnsub = fs.onSnapshot(fs.query(fs.collection(db, "transactions"), ...cons), (snap) => {
    state.transactions = sortTx(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    state.transactionsLoaded = true;
    afterLoad();
    emit();
  }, (err) => {
    if (err.code === "failed-precondition" && start) {
      // Індексу ще немає — вантажимо все, як раніше.
      console.warn("Потрібен індекс у Firebase (members + date). Поки що завантажую всі операції.", err);
      state.needsIndex = true; txStart = null; listenTx(); emit(); return;
    }
    console.error(err); state.transactionsLoaded = true; state.error = err.message; emit();
  });
}

function sortTx(list) {
  return list.sort((a, b) => (b.date || "").localeCompare(a.date || "") || tsMillis(b.createdAt) - tsMillis(a.createdAt));
}

// Довантажити старіші операції (для «Рік», «Весь час» тощо), починаючи з дати from.
export function ensureHistory(from) {
  if (!state.user || txStart === null || !txStart || from >= txStart) return;
  if (histFrom !== null && histFrom <= from) return;
  if (histUnsub) histUnsub();
  histFrom = from;
  state.historyLoading = true;
  const q = fs.query(fs.collection(db, "transactions"), fs.where("members", "array-contains", state.user.email),
    fs.where("date", ">=", from), fs.where("date", "<", txStart));
  histUnsub = fs.onSnapshot(q, (snap) => {
    state.olderTx = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.historyLoading = false;
    emit();
  }, (err) => { console.error(err); state.historyLoading = false; emit(); });
}
function stopHistory() {
  if (histUnsub) histUnsub();
  histUnsub = null; histFrom = null; state.olderTx = []; state.historyLoading = false;
}

// Усі завантажені операції: останні місяці + довантажена історія.
export function allTx() {
  return state.olderTx.length ? sortTx([...state.transactions, ...state.olderTx]) : state.transactions;
}

let afterLoadBusy = false;
async function afterLoad() {
  if (afterLoadBusy || !state.accountsLoaded || !state.transactionsLoaded) return;
  afterLoadBusy = true;
  try { syncTxMembers(); await rollover(); await syncOldTxMembers(); }
  finally { afterLoadBusy = false; }
}

// Власник рахунку раз на місяць «закриває» старі операції: додає їх до closedSum.
const rolled = new Set();
async function rollover() {
  if (state.needsIndex || txStart === null) return;
  const cutoff = cutoffDate();
  for (const acc of state.accounts) {
    const from = acc.closedBefore || "";
    if (!isOwner(acc) || from >= cutoff || from < txStart || rolled.has(acc.id + cutoff)) continue;
    rolled.add(acc.id + cutoff);
    let sum = 0;
    for (const t of state.transactions)
      if (t.date >= from && t.date < cutoff && (t.accountId === acc.id || t.toAccountId === acc.id)) sum += txEffect(t, acc.id);
    try {
      await fs.runTransaction(db, async (tr) => {
        const ref = fs.doc(db, "accounts", acc.id);
        const d = (await tr.get(ref)).data();
        if (!d || (d.closedBefore || "") !== from) return; // вже закрив інший телефон
        tr.update(ref, { closedSum: Math.round(((d.closedSum || 0) + sum) * 100) / 100, closedBefore: cutoff });
      });
    } catch (e) { console.warn("Не вдалося підсумувати старі операції", e); }
  }
}

// Зміна підсумку старих операцій, коли додають / змінюють / видаляють операцію з датою раніше closedBefore.
export function closedDeltas(oldTx, newTx) {
  const res = new Map();
  for (const [t, sign] of [[oldTx, -1], [newTx, 1]]) {
    if (!t) continue;
    for (const id of new Set([t.accountId, t.toAccountId])) {
      const acc = id && state.accounts.find((a) => a.id === id);
      if (!acc?.closedBefore || !(t.date < acc.closedBefore)) continue;
      res.set(id, (res.get(id) || 0) + sign * txEffect(t, id));
    }
  }
  return res;
}
export function applyClosedDeltas(batch, deltas) {
  for (const [id, d] of deltas) {
    const v = Math.round(d * 100) / 100;
    if (v) batch.update(fs.doc(db, "accounts", id), { closedSum: fs.increment(v) });
  }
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
  for (const t of allTx()) {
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

// Коли змінився склад учасників рахунку — власник оновлює доступ і до старих операцій,
// які на телефон не завантажуються.
const membersTried = new Set();
async function syncOldTxMembers() {
  for (const acc of state.accounts) {
    if (!isOwner(acc)) continue;
    const want = [...(acc.members || [])].sort().join(",");
    if ((acc.txMembersSynced || []).slice().sort().join(",") === want || membersTried.has(acc.id + want)) continue;
    membersTried.add(acc.id + want);
    try {
      const fixes = new Map();
      for (const f of ["accountId", "toAccountId"]) {
        const snap = await fs.getDocs(fs.query(fs.collection(db, "transactions"),
          fs.where("members", "array-contains", state.user.email), fs.where(f, "==", acc.id)));
        snap.forEach((d) => {
          const t = d.data();
          const a = state.accounts.find((x) => x.id === t.accountId);
          const b = t.toAccountId ? state.accounts.find((x) => x.id === t.toAccountId) : null;
          if (!a || (t.toAccountId && !b)) return;
          const m = [...new Set([...(a.members || []), ...(b?.members || [])])];
          if (m.slice().sort().join(",") !== (t.members || []).slice().sort().join(",")) fixes.set(d.id, m);
        });
      }
      const list = [...fixes];
      for (let i = 0; i < list.length; i += 400) {
        const batch = fs.writeBatch(db);
        list.slice(i, i + 400).forEach(([id, members]) => batch.update(fs.doc(db, "transactions", id), { members }));
        await batch.commit();
      }
      await fs.updateDoc(fs.doc(db, "accounts", acc.id), { txMembersSynced: acc.members || [] });
    } catch (e) { console.warn("Не вдалося оновити доступ до старих операцій", e); }
  }
}

export function stopSync() {
  unsubs.forEach((u) => u());
  unsubs = [];
  if (txUnsub) txUnsub();
  txUnsub = null; txStart = null;
  stopHistory();
  state.user = null;
  state.accounts = [];
  state.accountsLoaded = false;
  state.transactions = [];
  state.transactionsLoaded = false;
  state.plans = [];
  state.plansLoaded = false;
  state.plansError = null;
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
  // Коригування балансу: amount — різниця зі знаком (може бути від'ємною).
  if (t.type === "adjust") return t.accountId === accountId ? t.amount : 0;
  if (t.accountId === accountId) v += t.type === "income" ? t.amount : -t.amount;
  if (t.type === "transfer" && t.toAccountId === accountId) v += (t.toAmount ?? t.amount);
  return v;
}

// Баланс рахунку = початковий баланс + усі операції.
// Для інвестицій, якщо вказано поточну вартість: вартість + операції, додані після її оновлення.
export function accountBalance(acc) {
  const manual = acc.type === "investment" && typeof acc.currentValue === "number";
  const since = manual ? tsMillis(acc.valueUpdatedAt) : 0;
  // Старі операції (до closedBefore) вже підсумовані в closedSum.
  const closed = acc.closedBefore || "";
  let bal = manual ? acc.currentValue : (Number(acc.initialBalance) || 0) + (Number(acc.closedSum) || 0);
  for (const t of state.transactions) {
    if (t.accountId !== acc.id && t.toAccountId !== acc.id) continue;
    if (manual ? tsMillis(t.createdAt) <= since : t.date < closed) continue;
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
