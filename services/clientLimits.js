// Who is asking, how often they may ask, and how many free stickers they have left today.
//
// Many phones share one internet address (mobile networks, offices), so an address alone never decides one
// person's allowance. Browsers get a random device ID cookie; the address only has a much higher shared cap,
// which stops people from clearing the cookie to get endless free stickers.
const crypto = require('crypto');
const net = require('net');

const DEVICE_COOKIE = 'gs_device';
const FREE_DAILY_LIMIT = Math.max(1, parseInt(process.env.FREE_DAILY_LIMIT || '4', 10));
const FREE_DAILY_IP_LIMIT = Math.max(FREE_DAILY_LIMIT, parseInt(process.env.FREE_DAILY_IP_LIMIT || '40', 10));
const IP_RATE_MULTIPLIER = 3; // requests per minute allowed for one address, relative to one device

/**
 * The visitor's address. Forwarding headers can be faked by anyone who reaches this server directly, so they are
 * only read behind the hosting proxy. CF-Connecting-IP is overwritten by Cloudflare, which fronts Render.
 */
function getClientIp(req) {
  if (process.env.RENDER || process.env.TRUST_PROXY === '1') {
    const cloudflareIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (net.isIP(cloudflareIp)) return cloudflareIp;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (net.isIP(forwarded)) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}

/** One home or phone usually owns a whole IPv6 /64, so count those as one address. */
function getAddressKey(req) {
  const ip = getClientIp(req);
  if (net.isIP(ip) !== 6 || ip.toLowerCase().startsWith('::ffff:')) return `ip:${ip}`;
  const [head, tail = ''] = ip.toLowerCase().split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = ip.includes('::') ? Math.max(0, 8 - headParts.length - tailParts.length) : 0;
  const full = [...headParts, ...Array(missing).fill('0'), ...tailParts];
  return `ip:${full.slice(0, 4).map(p => p.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Middleware: gives each browser a random device ID, used only to count free stickers and requests. */
function deviceId(req, res, next) {
  const match = String(req.headers.cookie || '').match(/(?:^|;\s*)gs_device=([a-f0-9]{32})(?:;|$)/);
  req.deviceId = match ? match[1] : null;
  if (!req.deviceId) {
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(DEVICE_COOKIE, crypto.randomBytes(16).toString('hex'), {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: 365 * 24 * 60 * 60 * 1000,
      path: '/'
    });
  }
  next();
}

const sweepers = [];
setInterval(() => sweepers.forEach(sweep => sweep()), 5 * 60 * 1000).unref();

/** Rate limiter. Each call keeps its own counters, so looking up links never uses up conversions. */
function rateLimit({ windowMs, max, proMax, message }) {
  const counters = new Map();
  sweepers.push(() => {
    const now = Date.now();
    for (const [key, record] of counters) if (now > record.resetTime) counters.delete(key);
  });

  function hit(key, limit) {
    const now = Date.now();
    let record = counters.get(key);
    if (!record || now > record.resetTime) {
      record = { count: 0, resetTime: now + windowMs };
      counters.set(key, record);
    }
    record.count++;
    return record.count > limit ? record : null;
  }

  return (req, res, next) => {
    const isPro = Boolean(req.user && req.user.isPro);
    let blocked;
    if (req.user) {
      blocked = hit(`uid:${req.user.uid}`, isPro && proMax ? proMax : max);
    } else {
      blocked = hit(getAddressKey(req), max * IP_RATE_MULTIPLIER);
      if (!blocked && req.deviceId) blocked = hit(`device:${req.deviceId}`, max);
    }
    if (!blocked) return next();
    const waitSec = Math.max(1, Math.ceil((blocked.resetTime - Date.now()) / 1000));
    res.set('Retry-After', String(waitSec));
    res.status(429).json({ error: message || `Too many requests. Please wait ${waitSec} seconds.`, isPro });
  };
}

// Daily free stickers: key -> { date, stickers: Set of sticker IDs made today }
const dailyUsage = new Map();

function today() {
  return new Date().toISOString().slice(0, 10);
}

function stickersToday(key) {
  const record = dailyUsage.get(key);
  return record && record.date === today() ? record.stickers : null;
}

sweepers.push(() => {
  for (const [key, record] of dailyUsage) if (record.date !== today()) dailyUsage.delete(key);
});

function quotaKeys(req) {
  const own = [];
  if (req.user) own.push(`uid:${req.user.uid}`);
  if (req.deviceId) own.push(`device:${req.deviceId}`);
  // Accounts with a confirmed email have their own allowance and don't share one with their network
  const address = req.user && req.user.emailVerified ? null : getAddressKey(req);
  return { own, address };
}

function getQuota(req) {
  const now = new Date();
  const base = {
    date: today(),
    resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString()
  };
  if (req.user && req.user.isPro) return { isPro: true, limit: null, used: 0, remaining: null, ...base };

  const { own, address } = quotaKeys(req);
  const used = Math.max(0, ...own.map(key => stickersToday(key)?.size || 0));
  const addressLeft = address ? FREE_DAILY_IP_LIMIT - (stickersToday(address)?.size || 0) : Infinity;
  const ownLeft = Math.max(0, FREE_DAILY_LIMIT - used);
  return {
    isPro: false,
    limit: FREE_DAILY_LIMIT,
    used,
    remaining: Math.max(0, Math.min(ownLeft, addressLeft)),
    networkLimited: ownLeft > 0 && addressLeft <= 0,
    ...base
  };
}

/**
 * Counts a sticker against today's allowance before it is made. Making the same sticker again is free.
 * Returns { ok, undo }; call undo() if the sticker could not be made.
 */
function claimSticker(req, stickerId) {
  if (req.user && req.user.isPro) return { ok: true, undo() {} };
  const { own, address } = quotaKeys(req);
  if (own.some(key => stickersToday(key)?.has(stickerId))) return { ok: true, undo() {} };
  if (getQuota(req).remaining <= 0) return { ok: false, undo() {} };

  const added = [];
  for (const key of address ? [...own, address] : own) {
    if (!stickersToday(key)) dailyUsage.set(key, { date: today(), stickers: new Set() });
    const { stickers } = dailyUsage.get(key);
    if (!stickers.has(stickerId)) {
      stickers.add(stickerId);
      added.push(stickers);
    }
  }
  return { ok: true, undo: () => added.forEach(stickers => stickers.delete(stickerId)) };
}

module.exports = {
  FREE_DAILY_LIMIT,
  FREE_DAILY_IP_LIMIT,
  getClientIp,
  getAddressKey,
  deviceId,
  rateLimit,
  getQuota,
  claimSticker
};
