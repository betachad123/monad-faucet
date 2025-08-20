import 'dotenv/config';
import { Telegraf, Markup } from 'telegraf';
import Database from 'better-sqlite3';
import { createPublicClient, http, getAddress, isAddress } from 'viem';

// ====== ENV ======
const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("Missing BOT_TOKEN in .env");
  process.exit(1);
}
const ADMIN_IDS = (process.env.ADMIN_IDS || "").split(",").map(s => s.trim()).filter(Boolean).map(Number);
const MONAD_RPC = process.env.MONAD_RPC || "https://testnet-rpc.monad.xyz"; // Official docs show this endpoint.
const CHAIN_ID = Number(process.env.CHAIN_ID || 10143); // Monad Testnet chainId (per docs).

// Points config
const POINTS = {
  REFERRAL_JOIN: Number(process.env.POINTS_REFERRAL_JOIN || 10),
  SET_WALLET: Number(process.env.POINTS_SET_WALLET || 5)
};

// ====== DB ======
const db = new Database('./data.sqlite');
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id INTEGER UNIQUE NOT NULL,
  username TEXT,
  first_name TEXT,
  ref_code TEXT UNIQUE,
  referred_by INTEGER,
  wallet TEXT,
  points INTEGER DEFAULT 0,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_tg_id INTEGER NOT NULL,
  referee_tg_id INTEGER NOT NULL,
  created_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_users_refcode ON users(ref_code);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_tg_id);
`);

// ====== Helpers ======
const insertUser = db.prepare(`INSERT INTO users (tg_id, username, first_name, ref_code, referred_by, created_at) 
VALUES (@tg_id, @username, @first_name, @ref_code, @referred_by, @created_at)`);

const getUserByTgId = db.prepare(`SELECT * FROM users WHERE tg_id = ?`);
const getUserByRefCode = db.prepare(`SELECT * FROM users WHERE ref_code = ?`);
const updateUserWallet = db.prepare(`UPDATE users SET wallet = ?, points = points + ? WHERE tg_id = ?`);
const addReferral = db.prepare(`INSERT INTO referrals (referrer_tg_id, referee_tg_id, created_at) VALUES (?, ?, ?)`);
const hasReferral = db.prepare(`SELECT 1 FROM referrals WHERE referee_tg_id = ? LIMIT 1`);
const addPoints = db.prepare(`UPDATE users SET points = points + ? WHERE tg_id = ?`);
const topLeaders = db.prepare(`
  SELECT tg_id, username, first_name, points,
  (SELECT COUNT(*) FROM referrals r WHERE r.referrer_tg_id = u.tg_id) AS refs
  FROM users u
  ORDER BY points DESC, tg_id ASC
  LIMIT ?
`);
const statsFor = db.prepare(`
  SELECT points,
  (SELECT COUNT(*) FROM referrals r WHERE r.referrer_tg_id = u.tg_id) AS refs
  FROM users u WHERE tg_id = ?
`);

function makeRefCode(tg_id) {
  // short, deterministic code based on tg_id
  return Buffer.from(String(tg_id)).toString('base64').replace(/=+/g, '');
}

function nowSec() { return Math.floor(Date.now() / 1000); }

// ====== Chain client (optional hooks) ======
const client = createPublicClient({ chain: { id: CHAIN_ID, name: 'Monad Testnet', nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 }, rpcUrls: { default: { http: [MONAD_RPC] } } }, transport: http(MONAD_RPC) });

// ====== BOT ======
const bot = new Telegraf(BOT_TOKEN);

let botUsername = null;
async function ensureBotUsername() {
  if (!botUsername) {
    const me = await bot.telegram.getMe();
    botUsername = me.username;
  }
  return botUsername;
}

function refLinkFor(code) {
  return `https://t.me/${botUsername}?start=${code}`;
}

bot.start(async (ctx) => {
  await ensureBotUsername();
  const tg = ctx.from;
  const param = (ctx.startPayload || '').trim(); // Telegraf exposes start payload
  const exists = getUserByTgId.get(tg.id);
  if (!exists) {
    const ref_code = makeRefCode(tg.id);
    let referred_by = null;

    if (param) {
      const refUser = getUserByRefCode.get(param);
      if (refUser && refUser.tg_id !== tg.id) {
        referred_by = refUser.tg_id;
      }
    }

    insertUser.run({
      tg_id: tg.id,
      username: tg.username || null,
      first_name: tg.first_name || null,
      ref_code,
      referred_by,
      created_at: nowSec()
    });

    // If referred and not already counted, award points
    if (referred_by && !hasReferral.get(tg.id)) {
      addReferral.run(referred_by, tg.id, nowSec());
      addPoints.run(POINTS.REFERRAL_JOIN, referred_by);
    }
  }

  const user = getUserByTgId.get(tg.id);
  const link = refLinkFor(user.ref_code);

  await ctx.reply(
    `Welcome${tg.first_name ? ", " + tg.first_name : ""}! 🎉\n\n` +
    `This is a Refer & Earn bot for the Monad Testnet community.\n` +
    `• Share your unique link to earn points when friends join via your link.\n` +
    `• Set your testnet wallet to unlock extra points.\n\n` +
    `Your referral link:\n${link}`,
    Markup.inlineKeyboard([
      [Markup.button.url('🔗 Copy & Share Link', link)],
      [Markup.button.callback('👤 My Stats', 'mystats'), Markup.button.callback('🏆 Leaderboard', 'leaderboard')],
    ])
  );
});

bot.action('mystats', async (ctx) => {
  const tg = ctx.from;
  const user = getUserByTgId.get(tg.id);
  const s = statsFor.get(tg.id) || { points: 0, refs: 0 };
  const link = await ensureBotUsername().then(() => refLinkFor(user.ref_code));
  await ctx.answerCbQuery();
  await ctx.editMessageText(
    `👤 <b>Your Stats</b>\n` +
    `Refs: <b>${s.refs || 0}</b>\n` +
    `Points: <b>${s.points || 0}</b>\n` +
    `Wallet: <code>${user.wallet || 'not set'}</code>\n\n` +
    `Your link: ${link}`,
    { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.url('🔗 Share Link', link)]]) }
  );
});

bot.action('leaderboard', async (ctx) => {
  const rows = topLeaders.all(10);
  let text = '🏆 <b>Top 10 Leaderboard</b>\n\n';
  rows.forEach((r, i) => {
    const name = r.username ? '@' + r.username : (r.first_name || r.tg_id);
    text += `${i + 1}. ${name} — ${r.points} pts (${r.refs} refs)\n`;
  });
  await ctx.answerCbQuery();
  await ctx.editMessageText(text, { parse_mode: 'HTML' });
});

// Commands
bot.command('ref', async (ctx) => {
  await ensureBotUsername();
  const user = getUserByTgId.get(ctx.from.id);
  const link = refLinkFor(user.ref_code);
  await ctx.reply(`Your referral link:\n${link}`);
});

bot.command('setaddress', async (ctx) => {
  const parts = ctx.message.text.trim().split(/\s+/);
  if (parts.length < 2) {
    return ctx.reply("Usage: /setaddress <0xYourMonadTestnetAddress>");
  }
  const addr = parts[1];
  if (!isAddress(addr)) {
    return ctx.reply("That doesn't look like a valid EVM address. Try again.");
  }
  const checksum = getAddress(addr);
  updateUserWallet.run(checksum, POINTS.SET_WALLET, ctx.from.id);
  const s = statsFor.get(ctx.from.id);
  await ctx.reply(`Wallet set to <code>${checksum}</code>. You earned +${POINTS.SET_WALLET} pts.\nTotal points: ${s.points}`, { parse_mode: 'HTML' });
});

bot.command('balance', async (ctx) => {
  const s = statsFor.get(ctx.from.id) || { points: 0, refs: 0 };
  await ctx.reply(`👤 Points: ${s.points || 0}\n👥 Referrals: ${s.refs || 0}`);
});

// Admin helpers
bot.command('broadcast', async (ctx) => {
  if (!ADMIN_IDS.includes(ctx.from.id)) return;
  const msg = ctx.message.text.replace('/broadcast', '').trim();
  if (!msg) return ctx.reply('Usage: /broadcast your message');
  const all = db.prepare('SELECT tg_id FROM users').all();
  let sent = 0;
  for (const u of all) {
    try { await ctx.telegram.sendMessage(u.tg_id, msg); sent++; } catch {}
  }
  await ctx.reply(`Broadcast sent to ${sent} users.`);
});

bot.catch((err, ctx) => {
  console.error('Bot error:', err);
});

bot.launch().then(async () => {
  const me = await bot.telegram.getMe();
  botUsername = me.username;
  console.log(`Bot @${botUsername} is running...`);
});

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
