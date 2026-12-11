// Розпізнавання чеків і скріншотів за допомогою Gemini (Firebase AI Logic).
// Ключів у коді немає: доступ дає сам проєкт Firebase (потрібно увімкнути AI Logic у консолі).
import { app } from "./firebase.js";
import { state } from "./state.js";
import { expenseCategories, incomeCategories } from "./categories.js";

// Спершу пробуємо швидку «легку» модель, якщо недоступна — звичайну.
const MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];

let aiPromise = null;
function getAi() {
  if (!aiPromise) aiPromise = import("https://www.gstatic.com/firebasejs/13.5.0/firebase-ai.js")
    .then((m) => ({ m, ai: m.getAI(app, { backend: new m.GoogleAIBackend() }) }));
  return aiPromise;
}

// Зменшуємо фото до 1600 px, щоб швидше відправлялось.
async function toJpegBase64(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

function prompt(kind) {
  const exp = expenseCategories(state.settings).join(" | ");
  const inc = incomeCategories(state.settings).join(" | ");
  return `Ти допомагаєш вести сімейний облік фінансів. На зображенні ${kind === "camera" ? "фото паперового чека" : "скріншот (банківський застосунок, SMS, чек з інтернет-магазину тощо)"}.
Знайди ОДНУ підсумкову операцію і поверни ЛИШЕ JSON без пояснень:
{"type":"expense"|"income","amount":число (підсумкова сума до сплати, додатнє, крапка як роздільник),"currency":"PLN"|"UAH"|"USD"|"EUR"|null,"date":"YYYY-MM-DD"|null,"merchant":"назва магазину/отримувача"|null,"category":"одна категорія зі списку","comment":"короткий опис українською, напр. назва магазину і 2-3 основні товари","cardLast4":"останні 4 цифри платіжної картки, якщо їх видно (напр. з рядка ************1234 або *1234)"|null}
Категорії витрат: ${exp}
Категорії доходів: ${inc}
Категорію пиши точно так, як у списку (з емодзі). Якщо суму не видно — amount: null.`;
}

export async function recognize(file, kind) {
  const { m, ai } = await getAi();
  const data = await toJpegBase64(file);
  let lastErr;
  for (const name of MODELS) {
    try {
      const model = m.getGenerativeModel(ai, { model: name, generationConfig: { responseMimeType: "application/json", temperature: 0 } });
      const res = await model.generateContent([prompt(kind), { inlineData: { data, mimeType: "image/jpeg" } }]);
      const txt = res.response.text().replace(/^```(json)?|```$/g, "").trim();
      return JSON.parse(txt);
    } catch (e) { lastErr = e; console.warn("Модель " + name + " не спрацювала", e); }
  }
  throw lastErr;
}

export function explainError(e) {
  const msg = String(e?.message || e);
  if (!navigator.onLine) return "Немає з'єднання з інтернетом.";
  if (/App Check/i.test(msg))
    return "Firebase блокує розпізнавання через захист App Check. У консолі Firebase: App Check → вкладка APIs → Firebase AI Logic → Unenforce.";
  if (/api-not-enabled|not been used|disabled|PERMISSION_DENIED|\[403/i.test(msg))
    return "Розпізнавання ще не увімкнене в Firebase (розділ AI Logic → Gemini Developer API).";
  if (/quota|\[429|RESOURCE_EXHAUSTED/i.test(msg)) return "Вичерпано безкоштовний ліміт розпізнавань на сьогодні. Спробуй пізніше або введи вручну.";
  return "Не вдалося розпізнати. Технічна причина: " + msg.slice(0, 300);
}
