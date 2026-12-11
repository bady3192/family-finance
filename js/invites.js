// Запрошення до спільного рахунку через посилання (WhatsApp, Telegram, Viber…).
// Власник створює одноразове посилання з секретним кодом, яке діє 7 днів.
// Хто відкрив посилання й увійшов через Google — отримує доступ до рахунку.
import { db, fs } from "./firebase.js";
import { state } from "./state.js";
import { toast } from "./ui.js";

const DAYS_VALID = 7;

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 28);
}

export function inviteUrl(token) {
  return location.origin + location.pathname + "#/join?t=" + token;
}

export async function createInvite(acc) {
  const token = randomToken();
  await fs.setDoc(fs.doc(db, "invites", token), {
    accountId: acc.id,
    accountName: acc.name,
    ownerId: state.user.uid,
    ownerName: state.user.name,
    createdAt: fs.serverTimestamp(),
    expiresAt: fs.Timestamp.fromMillis(Date.now() + DAYS_VALID * 24 * 3600 * 1000),
    used: false
  });
  return token;
}

// Відкриває стандартне меню «Поділитися» на телефоні (WhatsApp, Telegram, Viber…).
// Якщо браузер так не вміє — копіює посилання.
export async function shareInvite(acc) {
  const url = inviteUrl(await createInvite(acc));
  const text = `${state.user.name} запрошує тебе до спільного рахунку «${acc.name}» у застосунку «Сімейні фінанси». Відкрий посилання й увійди через Google:`;
  if (navigator.share) {
    try { await navigator.share({ title: "Сімейні фінанси", text, url }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(text + " " + url); toast("Посилання скопійовано — встав його в месенджер"); }
  catch { window.prompt("Скопіюй посилання:", url); }
}

export async function getInvite(token) {
  const snap = await fs.getDoc(fs.doc(db, "invites", token));
  return snap.exists() ? snap.data() : null;
}

// Приймає запрошення: додає свій email до рахунку і позначає посилання використаним.
export async function acceptInvite(token, invite) {
  const me = state.user.email;
  const batch = fs.writeBatch(db);
  batch.update(fs.doc(db, "accounts", invite.accountId), {
    members: fs.arrayUnion(me),
    sharedWith: fs.arrayUnion(me),
    joinedVia: token,
    updatedAt: fs.serverTimestamp()
  });
  batch.update(fs.doc(db, "invites", token), { used: true, usedBy: me, usedAt: fs.serverTimestamp() });
  await batch.commit();
}
