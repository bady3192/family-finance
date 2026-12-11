// Курси валют.
// Беремо курси з Національного банку Польщі (api.nbp.pl): скільки злотих коштує 1 одиниця валюти.
// Якщо користувач ввів курс вручну, він має пріоритет.

const CACHE_KEY = "ff_rates_v1";
let rates = { PLN: 1 };      // PLN за 1 одиницю валюти
let ratesDate = null;
let manual = {};             // ручні курси з налаштувань: { USD: 3.95, ... }

export function setManualRates(obj) { manual = obj || {}; }
export function getRatesInfo() { return { rates: { ...rates }, date: ratesDate, manual: { ...manual } }; }

function rateOf(cur) {
  if (cur === "PLN") return 1;
  if (manual[cur] > 0) return manual[cur];
  return rates[cur];
}

// Перерахунок суми з однієї валюти в іншу. Повертає null, якщо курсу ще немає.
export function convert(amount, from, to) {
  if (from === to) return amount;
  const a = rateOf(from), b = rateOf(to);
  if (!a || !b) return null;
  return (amount * a) / b;
}

export async function loadRates() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached) { rates = cached.rates; ratesDate = cached.date; }
    const today = new Date().toISOString().slice(0, 10);
    if (cached && cached.fetchedOn === today) return;
    const res = await fetch("https://api.nbp.pl/api/exchangerates/tables/A/?format=json");
    if (!res.ok) throw new Error("NBP " + res.status);
    const [table] = await res.json();
    const r = { PLN: 1 };
    for (const x of table.rates) if (["USD", "EUR", "UAH"].includes(x.code)) r[x.code] = x.mid;
    rates = r; ratesDate = table.effectiveDate;
    localStorage.setItem(CACHE_KEY, JSON.stringify({ rates, date: ratesDate, fetchedOn: today }));
  } catch (e) {
    console.warn("Не вдалося завантажити курси", e);
  }
}
