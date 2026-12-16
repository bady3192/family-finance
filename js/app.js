// Головний файл: вхід, нижнє меню, перемикання екранів.
import { auth, authMod, configMissing } from "./firebase.js";
import { state, startSync, stopSync, notify } from "./state.js";
import { loadRates } from "./currency.js";
import { h } from "./ui.js";
import * as home from "./views/home.js";
import * as accounts from "./views/accounts.js";
import * as operations from "./views/operations.js";
import * as stats from "./views/stats.js";
import * as calendar from "./views/calendar.js";
import * as settings from "./views/settings.js";
import * as join from "./views/join.js";

const root = document.getElementById("app");

const ROUTES = {
  home: { view: home, label: "Головна", icon: "🏠" },
  operations: { view: operations, label: "Операції", icon: "🧾" },
  calendar: { view: calendar, label: "Календар", icon: "📅" },
  stats: { view: stats, label: "Статистика", icon: "📊" },
  accounts: { view: accounts, label: "Рахунки", icon: "💼" },
  settings: { view: settings, label: "Налаштування", icon: "⚙️" },
  join: { view: join, hidden: true }
};

function currentRoute() {
  const r = location.hash.replace(/^#\/?/, "").split("?")[0];
  return ROUTES[r] ? r : "home";
}

let cleanup = null;
function render() {
  if (cleanup) { cleanup(); cleanup = null; }
  root.innerHTML = "";

  if (configMissing) {
    root.append(h("div", { class: "login" },
      h("h1", {}, "Майже готово"),
      h("p", {}, "Потрібно вставити ключі Firebase у файл js/firebase-config.js. Інструкція — у docs/FIREBASE_SETUP.md.")));
    return;
  }
  if (!state.user) { root.append(loginScreen()); return; }

  const route = currentRoute();
  const main = h("main", { class: "content" });
  const nav = h("nav", { class: "tabbar" },
    Object.entries(ROUTES).filter(([, r]) => !r.hidden).map(([key, r]) =>
      h("a", { href: `#/${key}`, class: key === route ? "active" : "" },
        h("span", { class: "tab-icon" }, r.icon), h("span", { class: "tab-label" }, r.label))));
  root.append(main, nav);
  cleanup = ROUTES[route].view.render(main) || null;
}

function loginScreen() {
  const err = h("p", { class: "error" });
  const btn = h("button", { class: "btn primary big", onclick: async () => {
    err.textContent = "";
    const provider = new authMod.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await authMod.signInWithPopup(auth, provider);
    } catch (e) {
      if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
        await authMod.signInWithRedirect(auth, provider);
      } else if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
        err.textContent = "Не вдалося увійти: " + (e.code || e.message);
      }
    }
  } }, "Увійти через Google");
  return h("div", { class: "login" },
    h("img", { src: "icon.svg", class: "login-logo", alt: "" }),
    h("h1", {}, "Сімейні фінанси"),
    h("p", { class: "muted" }, currentRoute() === "join"
      ? "Тебе запросили до спільного рахунку. Увійди через Google, щоб прийняти запрошення."
      : "Облік рахунків, витрат і доходів для всієї родини."),
    btn, err);
}

authMod && auth && authMod.onAuthStateChanged(auth, (user) => {
  if (user) startSync(user); else stopSync();
  render();
});

window.addEventListener("hashchange", render);
loadRates().then(notify);
if (configMissing) render();
