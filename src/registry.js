// داده‌های ثبت‌نام و لاگ‌ها.
// همه چیز داخل یک Durable Object مشترک (با نام REGISTRY_NAME) ذخیره می‌شود؛
// از همان باندینگ FIGHT_ROOMS استفاده می‌کنیم، پس نیازی به تغییر wrangler نیست.

import { normalizeItems, itemLabels } from "./items.js";

export const REGISTRY_NAME = "__registry__";
export const LOG_TTL_MS = 48 * 60 * 60 * 1000;
export const FAMILIES = ["Stalker", "Scott", "Evans"];
export const REG_RACES = ["Vampire", "Elf", "Witcher", "Werewolf"];
// نژاد ثبت‌نام -> کلید نژاد در موتور بازی
export const REG_RACE_TO_KEY = { Vampire: "vamp", Elf: "elf", Witcher: "witcher", Werewolf: "wolf" };
export const NAME_RE = /^[A-Za-z]+(?:[ '\-][A-Za-z]+)*$/;
export const MAX_NAME = 32;

const TIME_ZONE = "Asia/Tehran";

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function formatTime(ms) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(ms);
}

export function parseCommand(text) {
  if (!text || !text.startsWith("/")) return null;
  return text.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
}

// پیام را به چند تکه (زیر محدودیت ۴۰۹۶ کاراکتر تلگرام) تقسیم می‌کند
export function chunkLines(lines, max = 3800) {
  const chunks = [];
  let current = "";
  for (const line of lines) {
    if (!line && !current) continue; // خط خالی اول هر پیام حذف می‌شود
    if (current && current.length + line.length + 1 > max) {
      chunks.push(current);
      current = "";
    }
    current += (current ? "\n" : "") + line;
  }
  if (current) chunks.push(current);
  return chunks;
}

export function registryStub(env) {
  return env.FIGHT_ROOMS.get(env.FIGHT_ROOMS.idFromName(REGISTRY_NAME));
}

// صدا زدن رجیستری از اتاق‌های گروه
export async function callRegistry(env, op, data = {}) {
  try {
    const res = await registryStub(env).fetch(`https://registry.internal/op/${op}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return await res.json();
  } catch (error) {
    console.error(`Registry ${op} failed:`, error?.message || String(error));
    return null;
  }
}

let cachedBotUsername = null;
export async function getBotUsername(env, tg) {
  if (env.BOT_USERNAME) return String(env.BOT_USERNAME).replace(/^@/, "");
  if (cachedBotUsername) return cachedBotUsername;
  const me = await tg.telegramApi(env, "getMe");
  cachedBotUsername = me?.username || null;
  return cachedBotUsername;
}

// پیام «اول ثبت‌نام کن» با دکمه لینک به پیوی ربات
export async function sendRegisterPrompt(env, tg, chatId, user) {
  const username = await getBotUsername(env, tg);
  const who = `<a href="tg://user?id=${user.id}">${esc(user.username ? "@" + user.username : user.first_name || "کاربر")}</a>`;
  const text = `📝 ${who}\nبرای استفاده از ربات باید ابتدا داخل ربات ثبت‌نام کنید.\nروی دکمه زیر بزنید تا به پیوی ربات منتقل شوید.`;
  const markup = username
    ? { inline_keyboard: [[{ text: "📝 ثبت‌نام", url: `https://t.me/${username}?start=register` }]] }
    : undefined;
  return tg.sendText(env, chatId, text, markup);
}

function logKey(t) {
  return `log:${String(t).padStart(15, "0")}:${Math.random().toString(36).slice(2, 8)}`;
}

// یوزرنیم تلگرام (اگر داشت)، وگرنه آیدی عددی
function who(entry, field) {
  const id = entry[field];
  const name = entry[`n_${field}`];
  return name ? `@${name}` : `آیدی ${id}`;
}

function logLine(entry) {
  const time = formatTime(entry.t);
  if (entry.type === "register") return `🆕 ${time} — ${who(entry, "uid")} ثبت‌نام کرد.`;
  if (entry.type === "edit") return `✏️ ${time} — ${who(entry, "uid")} پروفایلش را ویرایش کرد.`;
  if (entry.type === "delete") return `🗑 ${time} — ${who(entry, "uid")} ${who(entry, "target")} را حذف کرد.`;
  if (entry.type === "cancel") return `🛑 ${time} — ${who(entry, "uid")} مبارزه را کنسل کرد.`;
  if (entry.type === "reset") {
    return entry.target
      ? `🔄 ${time} — ${who(entry, "uid")} و ${who(entry, "target")} ریست جدول Board را نهایی کردند.`
      : `🔄 ${time} — ${who(entry, "uid")} جدول Board را ریست کرد.`;
  }
  if (entry.type === "onhere" || entry.type === "offhere") {
    const group = entry.chat_title ? `«${entry.chat_title}»` : `${entry.chat}`;
    return `${entry.type === "onhere" ? "🟢" : "🔴"} ${time} — ${who(entry, "uid")} ربات را در گروه ${group} ${entry.type === "onhere" ? "روشن" : "خاموش"} کرد.`;
  }
  if (entry.type === "off") return `🔴 ${time} — ${who(entry, "uid")} ربات را خاموش کرد.`;
  if (entry.type === "on") return `🟢 ${time} — ${who(entry, "uid")} ربات را روشن کرد.`;
  if (entry.type === "fight") {
    const result = entry.winner ? `${entry.winner === entry.p1 ? who(entry, "p1") : who(entry, "p2")} برنده شد.` : "مبارزه مساوی شد.";
    return `⚔️ ${time} — ${who(entry, "p1")} با ${who(entry, "p2")} مبارزه کرد و ${result}`;
  }
  return `${time} — ${entry.type}`;
}

export function formatLogMessages(entries) {
  if (!entries.length) return ["ℹ️ در ۴۸ ساعت گذشته رویدادی ثبت نشده است."];
  // بین هر رویداد یک خط خالی می‌ماند تا خواندنش راحت‌تر باشد
  const lines = ["📜 <b>لاگ ۴۸ ساعت گذشته</b> (به وقت تهران)", ""];
  entries.forEach((e, i) => {
    if (i > 0) lines.push("");
    lines.push(esc(logLine(e)));
  });
  return chunkLines(lines);
}

// شمارنده‌های Board (با /reset صفر می‌شوند؛ games/wins پروفایل ثابت می‌مانند)
export function boardOf(u) {
  return { games: u.board_games ?? u.games ?? 0, wins: u.board_wins ?? u.wins ?? 0 };
}

// متن پروفایل (کپشن عکس)
export function formatProfile(p) {
  const labels = itemLabels(normalizeItems(p.items));
  return [
    "👤 <b>پروفایل</b>",
    `اسم: <b>${esc(p.name)}</b>`,
    `لقب: ${p.nickname ? `<b>${esc(p.nickname)}</b>` : "-"}`,
    `خاندان: <b>${esc(p.family)}</b>`,
    `نژاد: <b>${esc(p.race)}</b>`,
    `🎮 تعداد کل بازی‌ها: <b>${p.games || 0}</b>`,
    `🏆 تعداد برد‌ها: <b>${p.wins || 0}</b>`,
    `🎒 اینونتوری: ${labels.length ? esc(labels.join("، ")) : "خالی"}`,
  ].join("\n");
}

// ارسال کارت پروفایل: با عکس (اگر دارد) و در غیر این صورت فقط متن
export async function sendProfileCard(env, tg, chatId, profile) {
  const caption = formatProfile(profile);
  if (profile.photo && (await tg.sendPhoto(env, chatId, profile.photo, caption))) return;
  await tg.sendText(env, chatId, caption);
}

// جدول Board: فقط افرادی که حداقل یک برد دارند، مرتب‌شده بر اساس درصد برد
export function formatBoardMessages(rows) {
  if (!rows.length) return ["🏆 <b>Board</b>\n\nNo wins recorded yet."];
  const lines = ["🏆 <b>Board</b>", ""];
  rows.forEach((r, i) => {
    lines.push(`${i + 1}. ${esc(r.name)} ${esc(r.family)} — 🏆 Wins: ${r.wins} | ⭐ Points: ${r.points}`);
  });
  lines.push("", "Win: +2 points | Loss: -1 point");
  return chunkLines(lines);
}

export class Registry {
  constructor(storage) {
    this.s = storage;
  }

  async getUser(id) {
    return (await this.s.get(`user:${id}`)) || null;
  }
  async putUser(user) {
    await this.s.put(`user:${user.user_id}`, user);
  }
  async allUsers() {
    const map = await this.s.list({ prefix: "user:" });
    return [...map.values()].sort((a, b) => a.registered_at - b.registered_at || a.user_id - b.user_id);
  }

  async getPending(id) {
    return (await this.s.get(`pending:${id}`)) || null;
  }
  async setPending(id, pending) {
    await this.s.put(`pending:${id}`, pending);
  }
  async clearPending(id) {
    await this.s.delete(`pending:${id}`);
  }

  // کارمندی که منتظر تایپ لقب برای یک کاربر است
  async getNickPending(staffId) {
    return (await this.s.get(`nick:${staffId}`)) || null;
  }
  async setNickPending(staffId, data) {
    await this.s.put(`nick:${staffId}`, data);
  }
  async clearNickPending(staffId) {
    await this.s.delete(`nick:${staffId}`);
  }

  // درخواست ریست Board در پیوی (توکن تایید)
  async getResetToken(staffId) {
    return (await this.s.get(`reset:${staffId}`)) || null;
  }
  async setResetToken(staffId, token) {
    await this.s.put(`reset:${staffId}`, token);
  }
  async clearResetToken(staffId) {
    await this.s.delete(`reset:${staffId}`);
  }

  async getSnapshot(staffId) {
    return (await this.s.get(`snap:${staffId}`)) || [];
  }
  async setSnapshot(staffId, ids) {
    await this.s.put(`snap:${staffId}`, ids);
  }

  async deleteKeys(keys) {
    for (let i = 0; i < keys.length; i += 128) await this.s.delete(keys.slice(i, i + 128));
  }

  async pruneLogs() {
    const cutoff = String(Date.now() - LOG_TTL_MS).padStart(15, "0");
    const old = await this.s.list({ prefix: "log:", end: `log:${cutoff}` });
    if (old.size) await this.deleteKeys([...old.keys()]);
  }

  async addLog(entry) {
    await this.pruneLogs();
    const t = Date.now();
    const full = { t, ...entry };
    // یوزرنیم فعلی هر آیدی را همان لحظه کنار لاگ ذخیره می‌کنیم
    for (const field of ["uid", "target", "p1", "p2"]) {
      if (full[field]) full[`n_${field}`] = (await this.getUser(full[field]))?.username || null;
    }
    await this.s.put(logKey(t), full);
  }

  // آمار بازی‌های تمام‌شده (مبارزه کنسل‌شده ثبت نمی‌شود)
  async recordFight(p1, p2, winner) {
    for (const id of [p1, p2]) {
      const u = await this.getUser(id);
      if (!u) continue;
      const b = boardOf(u);
      u.games = (u.games || 0) + 1;
      u.board_games = b.games + 1;
      if (winner && winner === id) {
        u.wins = (u.wins || 0) + 1;
        u.board_wins = b.wins + 1;
      } else {
        u.board_wins = b.wins;
      }
      await this.putUser(u);
    }
  }

  async getBoard() {
    const users = (await this.allUsers()).filter((u) => boardOf(u).wins >= 1 && boardOf(u).games >= 1);
    // امتیاز = ۲ به ازای هر برد، منهای ۱ به ازای هر باخت
    return users
      .map((u) => {
        const { games, wins } = boardOf(u);
        return { name: u.name, family: u.family, games, wins, losses: games - wins, points: wins * 2 - (games - wins) };
      })
      .sort((a, b) => b.points - a.points || b.wins - a.wins || a.games - b.games);
  }

  async resetBoard() {
    for (const u of await this.allUsers()) {
      const b = boardOf(u);
      if (b.games || b.wins || u.board_games === undefined) {
        // فقط Board صفر می‌شود؛ games/wins پروفایل دست نمی‌خورد
        u.games = u.games || 0;
        u.wins = u.wins || 0;
        u.board_games = 0;
        u.board_wins = 0;
        await this.putUser(u);
      }
    }
  }

  async isEnabled() {
    return (await this.s.get("bot:enabled")) !== false;
  }

  // وضعیت یک گروه: اگر برایش /onhere یا /offhere زده شده همان، وگرنه وضعیت کلی ربات
  async isEnabledFor(chatId) {
    const global = await this.isEnabled();
    if (chatId === undefined || chatId === null) return global;
    const override = await this.s.get(`group:${chatId}`);
    return override === undefined ? global : override;
  }

  // فقط وقتی ذخیره می‌شود که وضعیت گروه با وضعیت کلی فرق داشته باشد
  async setGroup(chatId, wantOn) {
    if ((await this.isEnabledFor(chatId)) === wantOn) return { changed: false };
    if (wantOn === (await this.isEnabled())) await this.s.delete(`group:${chatId}`);
    else await this.s.put(`group:${chatId}`, wantOn);
    return { changed: true };
  }

  async clearGroupOverrides() {
    const map = await this.s.list({ prefix: "group:" });
    if (map.size) await this.deleteKeys([...map.keys()]);
    return map.size;
  }
  async setEnabled(value) {
    await this.s.put("bot:enabled", Boolean(value));
  }

  async readLogs() {
    await this.pruneLogs();
    const map = await this.s.list({ prefix: "log:" });
    return [...map.values()].sort((a, b) => a.t - b.t);
  }

  // پاک کردن پروفایل کاربر (لاگ‌ها دست نمی‌خورند)
  async deleteUser(id) {
    const uid = Number(id);
    await this.s.delete(`user:${uid}`);
    await this.s.delete(`pending:${uid}`);
  }
}
