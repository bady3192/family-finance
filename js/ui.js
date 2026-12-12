// Дрібні допоміжні функції для побудови інтерфейсу.

// h("div", {class: "x", onclick: fn}, "текст", дочірній_елемент, ...)
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const CURRENCIES = ["PLN", "UAH", "USD", "EUR"];
const SYMBOLS = { PLN: "zł", UAH: "₴", USD: "$", EUR: "€" };

export function money(amount, currency) {
  const n = Number(amount) || 0;
  const s = n.toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${s} ${SYMBOLS[currency] || currency}`;
}

// Перетворює "12,50" або "12.50" на число 12.5
// Також розуміє «1 234,56», «1.234,56» і «1,234.56».
export function parseAmount(str) {
  let t = String(str).replace(/[\s\u00a0\u202f']/g, "");
  const c = t.lastIndexOf(","), d = t.lastIndexOf(".");
  if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (c >= 0) t = t.replace(",", ".");
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : NaN;
}

export const ACCOUNT_TYPES = {
  bank: { label: "Банківська картка / рахунок", icon: "💳" },
  cash: { label: "Готівка", icon: "💵" },
  investment: { label: "Брокерський / інвестиційний", icon: "📈" }
};

export function toast(text) {
  const t = h("div", { class: "toast" }, text);
  document.body.append(t);
  setTimeout(() => t.classList.add("show"), 10);
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 2500);
}

// Відкриває вікно знизу екрана (зручно на телефоні). Повертає функцію закриття.
export function sheet(title, content) {
  const close = () => {
    overlay.remove(); document.body.classList.remove("no-scroll");
    window.removeEventListener("hashchange", close);
  };
  window.addEventListener("hashchange", close); // перехід на інший екран закриває вікно
  const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) close(); } },
    h("div", { class: "sheet" },
      h("div", { class: "sheet-head" },
        h("h2", {}, title),
        h("button", { class: "icon-btn", onclick: close, "aria-label": "Закрити" }, "✕")),
      h("div", { class: "sheet-body" }, content)));
  document.body.append(overlay);
  document.body.classList.add("no-scroll");
  return close;
}

export function field(label, input, hint) {
  return h("label", { class: "field" }, h("span", {}, label), input, hint ? h("small", {}, hint) : null);
}

export function select(options, value) {
  return h("select", {}, options.map(([v, l]) => h("option", { value: v, selected: v === value ? true : null }, l)));
}

export function confirmBox(text) {
  return window.confirm(text);
}
