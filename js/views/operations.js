// Екран «Операції» — буде зроблено на кроці 2.
import { h } from "../ui.js";

export function render(el) {
  el.append(
    h("header", { class: "page-head" }, h("h1", {}, "Операції")),
    h("section", { class: "card center muted" }, "Цей екран з'явиться на кроці 2: витрати, доходи, перекази і фільтри."));
}
