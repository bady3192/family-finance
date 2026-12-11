// Екран «Статистика» — буде зроблено на кроці 3.
import { h } from "../ui.js";

export function render(el) {
  el.append(
    h("header", { class: "page-head" }, h("h1", {}, "Статистика")),
    h("section", { class: "card center muted" }, "Цей екран з'явиться на кроці 3: діаграми витрат за категоріями та по місяцях."));
}
