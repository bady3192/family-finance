// Екран «Рахунки»: створення, редагування, спільний доступ.
import { db, fs } from "../firebase.js";
import { state, onChange, accountBalance, isOwner, isIncluded, setIncluded } from "../state.js";
import { shareInvite } from "../invites.js";
import { h, money, ACCOUNT_TYPES, CURRENCIES, sheet, field, select, parseAmount, toast, confirmBox } from "../ui.js";

export function render(el) {
  const draw = () => {
    el.innerHTML = "";
    el.append(
      h("header", { class: "page-head" },
        h("h1", {}, "Рахунки"),
        h("button", { class: "btn primary", onclick: () => openEditor(null) }, "＋ Новий")));

    if (!state.accountsLoaded) { el.append(h("p", { class: "muted center" }, "Завантаження…")); return; }
    if (!state.accounts.length) {
      el.append(h("section", { class: "card" },
        h("p", {}, "Додай свої рахунки. Наприклад:"),
        h("ul", { class: "muted" },
          h("li", {}, "mBank — банківський, PLN"),
          h("li", {}, "ПриватБанк — банківський, UAH"),
          h("li", {}, "Монобанк — банківський, UAH"),
          h("li", {}, "Готівка — готівка"),
          h("li", {}, "XTB — інвестиційний"),
          h("li", {}, "Інжур — інвестиційний, UAH"))));
      return;
    }

    el.append(h("p", { class: "muted small hint" }, "Перемикач праворуч: враховувати рахунок у загальному балансі чи ні."));
    for (const [type, info] of Object.entries(ACCOUNT_TYPES)) {
      const list = state.accounts.filter((a) => a.type === type);
      if (!list.length) continue;
      el.append(h("h2", { class: "section-title" }, info.icon + " " + info.label),
        h("section", { class: "list card" }, list.map((a) => {
          const toggle = h("input", { type: "checkbox", checked: isIncluded(a), "aria-label": "Враховувати в загальному балансі",
            onchange: () => setIncluded(a, toggle.checked).then(() => toast(toggle.checked ? "Рахунок враховується в загальному балансі" : "Рахунок не враховується в загальному балансі")) });
          return h("div", { class: "row-wrap" + (isIncluded(a) ? "" : " excluded") },
            h("button", { class: "row", onclick: () => openEditor(a) },
              h("span", { class: "row-main" },
                h("span", { class: "row-title" }, a.name),
                a.cardMask ? h("small", { class: "muted card-mask" }, "💳 " + a.cardMask) : null,
                a.type === "investment" && a.quantity ? h("small", { class: "muted" }, invLine(a)) : null,
                h("small", { class: "muted" },
                  isOwner(a) ? (a.sharedWith?.length ? "👥 спільний: " + a.sharedWith.join(", ") : "особистий")
                    : "👥 власник: " + a.ownerEmail)),
              h("span", { class: "row-amount" + (accountBalance(a) < 0 ? " neg" : "") }, money(accountBalance(a), a.currency))),
            h("label", { class: "switch", title: "Враховувати в загальному балансі" }, toggle, h("span", { class: "slider" })));
        })));
    }
  };
  draw();
  return onChange(draw);
}

function openEditor(acc) {
  const isNew = !acc;
  const owner = isNew || isOwner(acc);
  const name = h("input", { type: "text", value: acc?.name || "", placeholder: "Напр., Монобанк", maxlength: 60 });
  const type = select(Object.entries(ACCOUNT_TYPES).map(([k, v]) => [k, v.icon + " " + v.label]), acc?.type || "bank");
  const currency = select(CURRENCIES.map((c) => [c, c]), acc?.currency || state.settings.baseCurrency);
  const initial = h("input", { type: "text", inputmode: "decimal", value: acc ? String(acc.initialBalance ?? 0) : "", placeholder: "0" });
  // Номер карти: зберігаємо ЛИШЕ перші 4 і останні 4 цифри (повний номер нікуди не відправляється).
  let cardMask = acc?.cardMask || "";
  const cardInput = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", maxlength: 23,
    value: cardMask, placeholder: "Напр., 5168 7573 1234 5678", disabled: owner ? null : true });
  const maskCard = () => {
    const raw = cardInput.value.trim();
    if (!raw) { cardMask = ""; return true; }
    if (raw === cardMask) return true; // не змінювали
    const d = raw.replace(/\D/g, "");
    if (d.length < 8) { toast("Введи щонайменше перші 4 і останні 4 цифри"); return false; }
    cardMask = `${d.slice(0, 4)} •••• •••• ${d.slice(-4)}`;
    cardInput.value = cardMask; // одразу ховаємо повний номер з екрана
    return true;
  };
  cardInput.addEventListener("blur", maskCard);
  cardInput.addEventListener("focus", () => { if (cardInput.value === cardMask && cardMask) cardInput.select(); });
  const cardField = field("Номер карти", cardInput, owner ? "Збережуться лише перші 4 і останні 4 цифри" : "Змінити може лише власник");

  // ISIN для інвестиційних рахунків: назва підтягується автоматично.
  const isinInput = h("input", { type: "text", autocapitalize: "characters", autocomplete: "off", maxlength: 12,
    value: acc?.isin || "", placeholder: "Напр., IE00B4L5Y983" });
  const isinStatus = h("small", { class: "muted" }, "Введи ISIN — назву знайду сам");
  let lookedUp = acc?.isin || "";
  const doLookup = async () => {
    const isin = isinInput.value.trim().toUpperCase().replace(/\s/g, "");
    isinInput.value = isin;
    if (!isin || isin === lookedUp) return;
    const { isValidIsin, lookupIsin } = await import("../scan.js");
    if (!isValidIsin(isin)) { isinStatus.textContent = "⚠️ Схоже, ISIN введено з помилкою"; return; }
    lookedUp = isin;
    isinStatus.textContent = "🔎 Шукаю назву…";
    try {
      const r = await lookupIsin(isin);
      if (!r) { isinStatus.textContent = "Назву не знайдено — впиши її вручну"; return; }
      name.value = r.name + (r.ticker ? ` (${r.ticker})` : "");
      isinStatus.textContent = r.source === "Gemini" ? "✨ Назву підказав Gemini — перевір, чи правильно" : "✅ Назву знайдено";
    } catch (e) { isinStatus.textContent = "Не вдалося знайти назву — впиши її вручну"; lookedUp = ""; }
  };
  isinInput.addEventListener("change", doLookup);
  const isinField = h("label", { class: "field" }, h("span", {}, "ISIN (необов'язково)"),
    h("div", { class: "inline", style: "margin-top:0" }, isinInput, h("button", { type: "button", class: "btn", onclick: () => { lookedUp = ""; doLookup(); } }, "Знайти")),
    isinStatus);

  // Інвестиції: стартова ціна × кількість = початкова вартість; поточна ціна × кількість = поточна вартість.
  const num = (v) => (v === undefined || v === null ? "" : String(v));
  const startPrice = h("input", { type: "text", inputmode: "decimal", value: num(acc?.startPrice), placeholder: "Ціна за 1 шт. при купівлі" });
  const quantity = h("input", { type: "text", inputmode: "decimal", value: num(acc?.quantity), placeholder: "Скільки штук / паїв" });
  const currentPrice = h("input", { type: "text", inputmode: "decimal", value: num(acc?.currentPrice), placeholder: "Ціна за 1 шт. зараз" });
  const invSummary = h("p", { class: "inv-summary" });
  const priceDate = acc?.priceUpdatedAt?.toDate ? "Оновлено: " + acc.priceUpdatedAt.toDate().toLocaleDateString("uk-UA") : "Онови, коли зміниться ціна";
  const invBox = h("div", { class: "inv-box" },
    h("div", { class: "grid2" }, field("Стартова ціна", startPrice), field("Кількість", quantity)),
    field("Поточна ціна активу", currentPrice, priceDate),
    invSummary);
  const calcInv = () => {
    const sp = parseAmount(startPrice.value), q = parseAmount(quantity.value), cp = parseAmount(currentPrice.value);
    const cur = currency.value;
    const parts = [];
    if (sp > 0 && q > 0) parts.push(`Вкладено: ${money(sp * q, cur)}`);
    if (cp > 0 && q > 0) parts.push(`Зараз: ${money(cp * q, cur)}`);
    if (sp > 0 && cp > 0 && q > 0) {
      const diff = (cp - sp) * q, pct = ((cp - sp) / sp) * 100;
      parts.push(`${diff >= 0 ? "📈 +" : "📉 "}${money(diff, cur)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`);
    }
    invSummary.textContent = parts.join(" · ");
  };
  [startPrice, quantity, currentPrice].forEach((i) => i.addEventListener("input", calcInv));
  currency.addEventListener("change", calcInv);
  calcInv();
  const initialField = field("Початковий баланс", initial, "Скільки грошей було на рахунку на момент початку обліку. Поточний баланс = початковий + усі операції.");
  const syncType = () => {
    const inv = type.value === "investment";
    invBox.style.display = isinField.style.display = inv ? "" : "none";
    initialField.style.display = inv ? "none" : "";
    cardField.style.display = type.value === "bank" ? "" : "none";
  };
  type.addEventListener("change", syncType); syncType();

  // Спільний доступ (лише для власника)
  let shared = [...(acc?.sharedWith || [])];
  const sharedList = h("div", { class: "chips" });
  // Довірені користувачі: усі, з ким у тебе вже є хоч один спільний рахунок.
  const trusted = [...new Set(state.accounts.flatMap((a) => a.members || []))]
    .filter((em) => em !== state.user.email).sort();
  const trustedBox = h("div", { class: "chips trusted" });
  const drawTrusted = () => {
    trustedBox.innerHTML = "";
    const rest = trusted.filter((em) => !shared.includes(em));
    trustedBox.style.display = owner && rest.length ? "" : "none";
    if (!rest.length) return;
    trustedBox.append(h("small", { class: "muted", style: "width:100%" }, "Швидко додати довірених:"));
    rest.forEach((em) => trustedBox.append(h("button", { type: "button", class: "chip chip-add",
      onclick: () => { shared.push(em); drawShared(); } }, "＋ " + em)));
  };
  const drawShared = () => {
    drawTrusted();
    sharedList.innerHTML = "";
    if (!shared.length) sharedList.append(h("small", { class: "muted" }, "Поки що доступ має лише власник."));
    shared.forEach((em) => sharedList.append(h("span", { class: "chip" }, em,
      owner ? h("button", { type: "button", onclick: () => { shared = shared.filter((x) => x !== em); drawShared(); } }, "✕") : null)));
  };
  drawShared();
  const emailInput = h("input", { type: "email", placeholder: "email дружини / чоловіка (Gmail)", autocapitalize: "off" });
  const addEmail = () => {
    const em = emailInput.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { toast("Перевір email"); return; }
    if (em === state.user.email) { toast("Це твій власний email"); return; }
    if (!shared.includes(em)) shared.push(em);
    emailInput.value = ""; drawShared();
  };

  const error = h("p", { class: "error" });
  const save = h("button", { class: "btn primary big", onclick: async () => {
    error.textContent = "";
    const init = type.value === "investment" || initial.value.trim() === "" ? 0 : parseAmount(initial.value);
    if (!name.value.trim()) { error.textContent = "Вкажи назву рахунку"; return; }
    if (Number.isNaN(init)) { error.textContent = "Початковий баланс має бути числом"; return; }
    if (!maskCard()) return;
    const isinVal = isinInput.value.trim().toUpperCase().replace(/\s/g, "");
    const data = {
      name: name.value.trim(), type: type.value, currency: currency.value,
      initialBalance: init, updatedAt: fs.serverTimestamp()
    };
    const newIsin = type.value === "investment" && isinVal ? isinVal : null;
    if (newIsin !== (acc?.isin ?? null)) data.isin = newIsin;
    if (type.value === "investment") {
      const sp = startPrice.value.trim() === "" ? null : parseAmount(startPrice.value);
      const q = quantity.value.trim() === "" ? null : parseAmount(quantity.value);
      const cp = currentPrice.value.trim() === "" ? null : parseAmount(currentPrice.value);
      if ([sp, q, cp].some((v) => v !== null && !(v >= 0))) { error.textContent = "Ціна і кількість мають бути числами"; return; }
      if (sp === null || q === null) { error.textContent = "Вкажи стартову ціну і кількість"; return; }
      data.startPrice = sp; data.quantity = q;
      data.initialBalance = Math.round(sp * q * 100) / 100;
      if (cp !== null && (cp !== acc?.currentPrice || q !== acc?.quantity)) {
        data.currentPrice = cp; data.priceUpdatedAt = fs.serverTimestamp();
        data.currentValue = Math.round(cp * q * 100) / 100; data.valueUpdatedAt = fs.serverTimestamp();
      }
    }
    save.disabled = true;
    try {
      if (isNew) {
        await fs.addDoc(fs.collection(db, "accounts"), {
          ...data, cardMask, ownerId: state.user.uid, ownerEmail: state.user.email,
          sharedWith: shared, members: [state.user.email, ...shared],
          source: "manual", // пізніше: "mbank" / "privatbank" / "monobank"
          createdAt: fs.serverTimestamp()
        });
      } else {
        if (owner) Object.assign(data, { sharedWith: shared, members: [acc.ownerEmail, ...shared], cardMask });
        await fs.updateDoc(fs.doc(db, "accounts", acc.id), data);
      }
      close(); toast("Збережено");
    } catch (e) {
      console.error(e); error.textContent = "Не вдалося зберегти: " + e.message; save.disabled = false;
    }
  } }, isNew ? "Створити рахунок" : "Зберегти");

  const del = !isNew && owner ? h("button", { class: "btn danger", onclick: async () => {
    if (!confirmBox(`Видалити рахунок «${acc.name}» разом з усіма його операціями? Цю дію не можна скасувати.`)) return;
    try {
      // Разом з рахунком видаляємо і його операції.
      const txs = state.transactions.filter((t) => t.accountId === acc.id || t.toAccountId === acc.id);
      for (let i = 0; i < txs.length; i += 400) {
        const batch = fs.writeBatch(db);
        txs.slice(i, i + 400).forEach((t) => batch.delete(fs.doc(db, "transactions", t.id)));
        await batch.commit();
      }
      await fs.deleteDoc(fs.doc(db, "accounts", acc.id)); close(); toast("Рахунок видалено");
    }
    catch (e) { error.textContent = "Не вдалося видалити: " + e.message; }
  } }, "Видалити рахунок") : null;

  const close = sheet(isNew ? "Новий рахунок" : acc.name, [
    field("Назва", name),
    field("Тип", type),
    isinField,
    field("Валюта", currency),
    cardField,
    initialField,
    invBox,
    h("div", { class: "field" }, h("span", {}, "Спільний доступ"), sharedList, trustedBox,
      !owner ? h("small", { class: "muted" }, "Керувати доступом може лише власник: " + acc.ownerEmail)
        : isNew ? h("small", { class: "muted" }, "Після створення рахунку тут з'явиться кнопка «Поділитись доступом».")
        : h("button", { type: "button", class: "btn primary share-btn", onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try { await shareInvite(acc); } catch (err) { error.textContent = "Не вдалося створити запрошення: " + err.message; }
            b.disabled = false;
          } }, "📤 Поділитись доступом"),
      owner ? h("details", { class: "alt-share" }, h("summary", {}, "або додати за email"),
        h("div", { class: "inline" }, emailInput, h("button", { type: "button", class: "btn", onclick: addEmail }, "Додати"))) : null),
    error, save, del
  ]);
}

function invLine(a) {
  const price = a.currentPrice ?? a.startPrice;
  let t = `${a.quantity} шт × ${money(price, a.currency)}`;
  if (a.startPrice > 0 && a.currentPrice > 0) {
    const pct = ((a.currentPrice - a.startPrice) / a.startPrice) * 100;
    t += ` · ${pct >= 0 ? "📈 +" : "📉 "}${pct.toFixed(1)}%`;
  }
  return t;
}
