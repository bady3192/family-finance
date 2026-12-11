import { state, saveSettings } from "./state.js";

// Стандартні категорії. Свої категорії користувач додає в Налаштуваннях.
export const DEFAULT_EXPENSE_CATEGORIES = [
  "🛒 Продукти", "🚌 Транспорт", "⛽ Пальне", "🏠 Житло", "💡 Комунальні",
  "💊 Здоров'я", "🎬 Розваги", "👕 Одяг", "🎁 Подарунки", "🍽️ Кафе і ресторани",
  "📱 Зв'язок та інтернет", "🧒 Діти", "📚 Освіта", "✈️ Подорожі", "🐾 Тварини", "📦 Інше"
];

export const DEFAULT_INCOME_CATEGORIES = [
  "💼 Зарплата", "🧑‍💻 Підробіток", "📈 Інвестиційний дохід", "🎁 Подарунок", "↩️ Повернення коштів", "📦 Інше"
];

export function expenseCategories(settings) {
  return [...DEFAULT_EXPENSE_CATEGORIES, ...(settings.customCategories || []).filter((c) => (c.kind || "expense") === "expense").map((c) => c.name)];
}

export function incomeCategories(settings) {
  return [...DEFAULT_INCOME_CATEGORIES, ...(settings.customCategories || []).filter((c) => c.kind === "income").map((c) => c.name)];
}

export function saveCustomCategory(name, kind) {
  const all = [...expenseCategories(state.settings), ...incomeCategories(state.settings)];
  if (all.includes(name)) return Promise.resolve();
  return saveSettings({ customCategories: [...(state.settings.customCategories || []), { name, kind }] });
}
