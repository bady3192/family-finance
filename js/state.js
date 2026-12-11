// Спільний стан застосунку: хто увійшов, його налаштування, рахунки.
// Дані з Firestore приходять у реальному часі (onSnapshot), тож зміни дружини
// з'являються на твоєму телефоні одразу, і навпаки.
import { db, fs } from "./firebase.js";
import { setManualRates } from "./currency.js";

export const state = {
  user: null,          // { uid, email, name }
  settings: { baseCurrency: "PLN", customCategories: [], manualRates: {}, excludedAccounts: [] },
  accounts: [],
  accountsLoaded: false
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
    emit();
  }, (err) => { console.error(err); state.accountsLoaded = true; state.error = err.message; emit(); }));
}

export function stopSync() {
  unsubs.forEach((u) => u());
  unsubs = [];
  state.user = null;
  state.accounts = [];
  state.accountsLoaded = false;
}

export function saveSettings(patch) {
  return fs.setDoc(fs.doc(db, "users", state.user.uid), patch, { merge: true });
}

// Баланс рахунку. На кроці 2 сюди додадуться операції.
export function accountBalance(acc) {
  if (acc.type === "investment" && typeof acc.currentValue === "number") return acc.currentValue;
  return Number(acc.initialBalance) || 0;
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
