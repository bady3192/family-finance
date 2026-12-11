// Екран, який відкривається за посиланням-запрошенням.
import { state } from "../state.js";
import { getInvite, acceptInvite } from "../invites.js";
import { h } from "../ui.js";

export function tokenFromHash() {
  return new URLSearchParams(location.hash.split("?")[1] || "").get("t");
}

export function render(el) {
  const token = tokenFromHash();
  const box = h("section", { class: "card center" }, h("p", { class: "muted" }, "Перевіряю запрошення…"));
  el.append(h("header", { class: "page-head" }, h("h1", {}, "Запрошення")), box);

  const show = (...children) => { box.innerHTML = ""; box.append(...children); };
  const goHome = h("a", { class: "btn primary big", href: "#/home" }, "На головну");

  (async () => {
    if (!token) return show(h("p", {}, "Посилання неповне."), goHome);
    if (state.accounts.some((a) => a.joinedVia === token && a.members?.includes(state.user.email)))
      return show(h("p", {}, "✅ Ти вже маєш доступ до цього рахунку."), goHome);
    let inv;
    try { inv = await getInvite(token); } catch (e) { inv = null; }
    if (!inv) return show(h("p", {}, "Запрошення не знайдено. Попроси надіслати нове посилання."), goHome);
    if (inv.used) return show(h("p", {}, "Це посилання вже використали. Попроси надіслати нове."), goHome);
    if (inv.expiresAt.toMillis() < Date.now()) return show(h("p", {}, "Термін дії посилання минув. Попроси надіслати нове."), goHome);
    if (inv.ownerId === state.user.uid) return show(h("p", {}, "Це твоє власне запрошення. Перешли його тому, з ким хочеш поділитися рахунком."), goHome);

    const err = h("p", { class: "error" });
    const btn = h("button", { class: "btn primary big", onclick: async () => {
      btn.disabled = true; err.textContent = "";
      try {
        await acceptInvite(token, inv);
        show(h("p", {}, `✅ Готово! Рахунок «${inv.accountName}» тепер є у тебе.`), goHome);
      } catch (e) {
        console.error(e); err.textContent = "Не вдалося прийняти: " + e.message; btn.disabled = false;
      }
    } }, "Прийняти запрошення");
    show(
      h("p", {}, h("b", {}, inv.ownerName), " запрошує тебе до спільного рахунку"),
      h("p", { class: "hero-sum" }, inv.accountName),
      h("p", { class: "muted small" }, "Ви обоє зможете бачити й додавати операції в цьому рахунку."),
      btn, err);
  })();
}
