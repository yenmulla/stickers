const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Load local .env file automatically if present (without overriding existing OS env vars)
(function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (e) {
    console.warn('[Env] Could not parse .env file:', e.message);
  }
})();

const { resolveMedia, extractDownloadOptions, downloadWithYtDlp } = require('./services/twitterResolver');
const { convertToSticker, MAX_WHATSAPP_SIZE } = require('./services/converter');
const { SEO_SLUGS, renderSeoPage, renderSharedStickerPage } = require('./services/seoPages');
const { assertPublicUrl, mediaHeaders, safeGet, safeMediaType } = require('./services/safeFetch');
const { FREE_DAILY_LIMIT, deviceId, rateLimit, getQuota, claimSticker } = require('./services/clientLimits');
const {
  getPublicConfig,
  optionalAuth,
  requireAuth,
  handleGetMe,
  handleDeleteAccount,
  handlePaystackInitialize,
  handlePaystackVerify,
  handlePaystackManageLink,
  handlePaystackWebhook
} = require('./services/authAndBilling');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

// Helper to get active LAN IP addresses
function getNetworkAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254')) {
        addresses.push({ interface: name, ip: net.address, url: `http://${net.address}:${PORT}` });
      }
    }
  }
  return addresses;
}

// Directories
const PUBLIC_DIR = path.join(__dirname, 'public');
const STICKERS_DIR = path.join(PUBLIC_DIR, 'stickers');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

[PUBLIC_DIR, STICKERS_DIR, UPLOADS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Multer storage for direct file uploads
const MAX_UPLOAD_MB = Math.max(50, parseInt(process.env.MAX_UPLOAD_MB || '200', 10));
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 } // 200MB max upload by default
});

const uploadStickerFiles = upload.fields([
  { name: 'mediaFile', maxCount: 1 },
  { name: 'soundFile', maxCount: 1 }
]);

function uploadSingleMedia(req, res, next) {
  uploadStickerFiles(req, res, (err) => {
    if (!err) {
      if (req.files && req.files.mediaFile && req.files.mediaFile[0]) {
        req.file = req.files.mediaFile[0];
      }
      if (req.files && req.files.soundFile && req.files.soundFile[0]) {
        req.soundFile = req.files.soundFile[0];
      }
      return next();
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        console.warn(`[Upload] Rejected oversized file (${err.field || 'mediaFile'}): exceeds ${MAX_UPLOAD_MB}MB limit`);
        return res.status(413).json({
          error: `File is too large. Maximum upload size is ${MAX_UPLOAD_MB} MB. Try trimming or uploading a shorter clip.`,
          code: 'LIMIT_FILE_SIZE'
        });
      }
      return res.status(400).json({
        error: `File upload error: ${err.message}`,
        code: err.code
      });
    }
    return res.status(400).json({ error: err.message || 'Failed to upload media file' });
  });
}

/**
 * Computes a fast, low-memory SHA-256 fingerprint of an uploaded file
 * using file size + first and last 64KB chunks (avoids reading 200MB into RAM).
 */
function fingerprintUploadedFile(filePath) {
  const stat = fs.statSync(filePath);
  const hash = crypto.createHash('sha256');
  hash.update(`size:${stat.size}|`);
  const chunkSize = Math.min(65536, stat.size);
  if (chunkSize > 0) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(chunkSize);
      fs.readSync(fd, buf, 0, chunkSize, 0);
      hash.update(buf);
      if (stat.size > chunkSize * 2) {
        fs.readSync(fd, buf, 0, chunkSize, stat.size - chunkSize);
        hash.update(buf);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
  return 'upload_' + hash.digest('hex').slice(0, 20);
}

app.use(cors());

// Paystack Webhook MUST be mounted before express.json() to receive raw payload for HMAC-SHA512 verification
app.post('/api/billing/paystack/webhook', express.raw({ type: 'application/json' }), handlePaystackWebhook);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(optionalAuth);

// Baseline security headers for every response
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  next();
});

// Serve signed Release APK before express.static so /download/twitsticker.apk is never shadowed or browser-cached
app.get(['/download/twitsticker.apk', '/api/app/download'], (req, res) => {
  const apkPath = path.resolve(PUBLIC_DIR, 'download/twitsticker.apk');

  if (!fs.existsSync(apkPath)) {
    return res.status(404).json({ error: 'TwitSticker release APK unavailable.' });
  }
  const stat = fs.statSync(apkPath);
  res.writeHead(200, {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Length': stat.size,
    'Content-Disposition': 'attachment; filename="TwitSticker.apk"',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  const readStream = fs.createReadStream(apkPath);
  readStream.pipe(res);
});

// Lightweight health/keep-warm endpoint (keeps Render free tier awake for Googlebot)
app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send('ok');
});

// Explicit XML sitemap & robots.txt routes with edge-friendly cache headers for Googlebot
app.get('/sitemap.xml', (req, res) => {
  const sitemapPath = path.join(PUBLIC_DIR, 'sitemap.xml');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400');
  return res.sendFile(sitemapPath, { cacheControl: false });
});

// Android App Links: proves gifsticker.site and the Android app belong together, so Google Search results can open in the app.
// Fingerprints are public (they ship inside every APK). Google Play re-signs the app with its own key, so both keys are listed.
const ANDROID_CERT_SHA256 = [
  '26:DE:85:0F:2F:B5:B1:2E:7A:D4:F5:B0:AA:C5:A1:4E:F6:4D:1A:69:1E:FF:45:06:C3:07:80:D2:44:F3:C0:2C', // Google Play app signing key
  '4F:89:7D:95:12:3B:6F:58:01:3A:7B:3E:CD:81:10:5A:57:89:C4:3D:32:4F:15:CB:91:82:69:A6:71:B2:3F:14' // upload key: APK downloaded from the site
];
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: 'com.twitsticker.app',
      sha256_cert_fingerprints: ANDROID_CERT_SHA256
    }
  }]);
});

app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
    } else if (/\.(xml|txt)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400');
    } else if (/\.(png|jpg|jpeg|svg|webp|ico|woff2?)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
    } else if (/\.(css|js|webmanifest)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=3600');
    }
  }
}));

// 301 redirect legacy near-duplicate SEO landing pages back to canonical homepage (/)
// to prevent doorway-page / duplicate-content cannibalization and consolidate ranking signals
const seoRoutePaths = SEO_SLUGS.map(slug => `/${slug}`);
app.get(seoRoutePaths, (req, res) => {
  const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  return res.redirect(301, '/' + query);
});

// Priority single-worker conversion queue (Pro users jump ahead of free jobs)
class ConversionQueue {
  constructor(maxConcurrent = 1, maxQueueLength = 25) {
    this.maxConcurrent = maxConcurrent;
    this.maxQueueLength = maxQueueLength;
    this.running = 0;
    this.queue = [];
  }

  enqueue(taskFn, { priority = 0 } = {}) {
    const limit = priority > 0 ? this.maxQueueLength + 15 : this.maxQueueLength;
    if (this.queue.length >= limit) {
      const err = new Error('High server load: conversion queue is full. Please try again in 10-15 seconds.');
      err.status = 429;
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      const entry = { taskFn, resolve, reject, priority };
      if (priority > 0) {
        // Insert after any existing higher/equal priority jobs, ahead of standard free jobs
        const insertIdx = this.queue.findIndex(item => item.priority < priority);
        if (insertIdx === -1) {
          this.queue.push(entry);
        } else {
          this.queue.splice(insertIdx, 0, entry);
        }
      } else {
        this.queue.push(entry);
      }
      this.dequeue();
    });
  }

  dequeue() {
    if (this.running >= this.maxConcurrent || this.queue.length === 0) return;
    this.running++;
    const { taskFn, resolve, reject } = this.queue.shift();
    taskFn()
      .then(resolve)
      .catch(reject)
      .finally(() => {
        this.running--;
        this.dequeue();
      });
  }

  getStatus() {
    return {
      running: this.running,
      queued: this.queue.length,
      proQueued: this.queue.filter(q => q.priority > 0).length
    };
  }
}

const conversionQueue = new ConversionQueue(1, 25);

// Map to coordinate in-flight conversions (Single-Flight Pattern)
// Prevents duplicate concurrent conversions of the exact same video
const inFlightConversions = new Map();

/**
 * Computes a deterministic cache identifier based on the source media and conversion parameters.
 * If two requests ask for the same video with the same trim/fps/fit/effects, they yield identical IDs.
 */
function computeStickerCacheId({
  inputKey, startTime, duration, fps, quality, fitMode, speed,
  loopMode, borderStyle, overlayText, textPosition, textColor,
  includeSound, soundKey, metadata
}) {
  const norm = [
    inputKey.trim(),
    Number(startTime || 0).toFixed(2),
    Number(duration || 3.5).toFixed(2),
    parseInt(fps || 14, 10),
    parseInt(quality || 70, 10),
    fitMode === 'crop' ? 'crop' : 'fit',
    Number(speed || 1.0).toFixed(2),
    loopMode || 'normal',
    borderStyle || 'none',
    (overlayText || '').trim(),
    textPosition || 'bottom',
    textColor || 'white',
    includeSound ? 'sound:1' : 'sound:0',
    soundKey || 'none',
    (metadata.packName || 'TwitSticker').trim(),
    (metadata.author || 'gifsticker.site').trim(),
    ((metadata.emojis || ['🔥', '✨'])).slice(0, 3).sort().join(',')
  ].join('|');

  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 24);
}

/**
 * Updates mtime/atime of cached files to keep them alive in LRU cache
 */
function touchCachedFiles(stickerId) {
  const now = new Date();
  ['.webp', '.wastickers', '.json', '.opus'].forEach(ext => {
    const f = path.join(STICKERS_DIR, `${stickerId}${ext}`);
    if (fs.existsSync(f)) {
      try { fs.utimesSync(f, now, now); } catch (e) {}
    }
  });
}

// 0. Public Auth & Billing Config (exposes only public Firebase Web SDK config & Paystack plan tiers)
app.use('/api', deviceId);
app.get('/api/config/public', (req, res) => {
  res.json({
    ...getPublicConfig(),
    freeDailyLimit: FREE_DAILY_LIMIT
  });
});

// Quota: Return remaining daily free sticker generations (or unlimited for Pro)
app.get('/api/quota', (req, res) => {
  res.json(getQuota(req));
});

// Auth: Return fresh user profile + Pro status from Firebase Admin
app.get('/api/auth/me', requireAuth, handleGetMe);

// Auth: Permanently delete the signed-in account
app.post('/api/auth/delete-account', rateLimit({ windowMs: 60 * 1000, max: 5, message: 'Too many attempts. Please wait a minute.' }), requireAuth, handleDeleteAccount);

// Billing (Paystack): Initialize hosted Checkout / Subscription for 1 Month / 6 Months / 1 Year Pro
app.post('/api/billing/paystack/initialize', rateLimit({ windowMs: 60 * 1000, max: 15, proMax: 30, message: 'Too many checkout requests. Please wait a minute.' }), requireAuth, handlePaystackInitialize);

// Billing (Paystack): Verify transaction immediately upon redirect back from Paystack
app.post('/api/billing/paystack/verify', rateLimit({ windowMs: 60 * 1000, max: 15, message: 'Too many checks. Please wait a minute.' }), requireAuth, handlePaystackVerify);

// Billing (Paystack): Generate hosted subscription management link
app.post('/api/billing/paystack/manage-link', requireAuth, handlePaystackManageLink);

// 1. Extract GIF, video, or social post URL
app.post('/api/extract', rateLimit({ windowMs: 60 * 1000, max: 30, proMax: 120, message: 'Too many extraction requests. Please wait a moment.' }), async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Please provide a valid GIF, video, or post URL' });
    }

    const mediaInfo = await resolveMedia(url);
    res.json(mediaInfo);
  } catch (err) {
    console.error('Extraction error:', err.message);
    res.status(400).json({ error: err.message || 'Failed to extract GIF or video from link' });
  }
});

/**
 * Streams an outside image, video or sound to the visitor. Anything else (web pages, scripts, SVG) is refused:
 * served from our domain it could run as our own page and read a visitor's saved login.
 */
async function streamRemoteMedia(req, res, mediaUrl, { extHint = '', filename = '' } = {}) {
  let upstreamReq = null;
  res.on('close', () => { if (upstreamReq) upstreamReq.destroy(); });

  try {
    let upstream;
    for (const attemptMode of ['default', 'alternate']) {
      upstream = await safeGet(mediaUrl, {
        headers: parsed => ({
          ...mediaHeaders(parsed, attemptMode),
          ...(req.headers.range && !filename ? { Range: req.headers.range } : {})
        }),
        onRequest: r => { upstreamReq = r; }
      });
      if (upstream.res.statusCode !== 403 || attemptMode === 'alternate') break;
      upstream.res.resume(); // retry with a different Referer
    }

    const { res: media, url: finalUrl } = upstream;
    if (![200, 206].includes(media.statusCode)) {
      media.resume();
      return res.status(media.statusCode === 416 ? 416 : 502).type('text/plain').send('The media server refused this file');
    }
    const contentType = safeMediaType(media.headers['content-type'], finalUrl, extHint);
    if (!contentType) {
      media.destroy();
      return res.status(415).type('text/plain').send('This link is not an image, video or sound');
    }

    res.status(media.statusCode);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    for (const name of ['content-range', 'content-length', 'content-encoding']) {
      if (media.headers[name]) res.setHeader(name, media.headers[name]);
    }
    if (filename) {
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
    } else {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    media.on('error', () => res.destroy());
    media.pipe(res);
  } catch (err) {
    if (res.headersSent || res.destroyed) return res.destroy();
    if (err.code === 'BLOCKED_URL') return res.status(400).type('text/plain').send(err.message);
    console.warn('[Media] Proxy notice:', err.message);
    res.status(502).type('text/plain').send('Could not load this media');
  }
}

// 1.1 Media Proxy endpoint (bypasses CDN 403 hotlinking blocks for video/GIF previews)
app.get('/api/proxy-media', rateLimit({ windowMs: 60 * 1000, max: 240, proMax: 600, message: 'Too many previews. Please wait a moment.' }), (req, res) => {
  if (typeof req.query.url !== 'string' || !req.query.url) {
    return res.status(400).type('text/plain').send('Missing url parameter');
  }
  return streamRemoteMedia(req, res, req.query.url);
});

function sanitizeDownloadFilename(name, ext) {
  const cleanExt = (ext || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
  const base = (name || 'twitsticker-media')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[^a-zA-Z0-9_\- ]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 60) || 'twitsticker-media';
  return `${base}.${cleanExt}`;
}

// 1.2 Inspect Social Media URL for Downloadable Formats (Twitter/X, TikTok, Instagram, Reddit, YouTube, Pinterest, Facebook, etc.)
app.post('/api/media/inspect', rateLimit({ windowMs: 60 * 1000, max: 30, proMax: 120, message: 'Too many media lookup requests. Please wait a moment.' }), async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Please paste a valid social media link' });
    }
    const result = await extractDownloadOptions(url);
    res.json(result);
  } catch (err) {
    console.error('[Media Inspect] Error:', err.message);
    res.status(400).json({ error: err.message || 'Could not find downloadable media at this link' });
  }
});

// 1.3 Stream / Download Social Media File with Attachment Headers (supports direct streams + yt-dlp merged HD / MP3 audio)
app.get('/api/media/download', rateLimit({ windowMs: 60 * 1000, max: 20, proMax: 100, message: 'Too many downloads. Please wait a moment.' }), async (req, res) => {
  const directUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const sourceUrl = typeof req.query.sourceUrl === 'string' ? req.query.sourceUrl.trim() : '';
  const formatId = typeof req.query.formatId === 'string' ? req.query.formatId.trim() : '';
  const mode = req.query.mode === 'audio' ? 'audio' : 'video';
  const needsMerge = req.query.needsMerge === '1' || mode === 'audio';
  const requestedExt = typeof req.query.ext === 'string' ? req.query.ext.trim() : (mode === 'audio' ? 'mp3' : 'mp4');
  const filename = sanitizeDownloadFilename(typeof req.query.filename === 'string' ? req.query.filename : 'twitsticker-media', requestedExt);

  // Path A: yt-dlp merge (adaptive HD video+audio or MP3 audio extraction)
  if (needsMerge && sourceUrl) {
    try {
      await assertPublicUrl(sourceUrl);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const tempBase = `dl-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ext = mode === 'audio' ? 'mp3' : 'mp4';
    const expectedPath = path.join(UPLOADS_DIR, `${tempBase}.${ext}`);
    const templatePath = path.join(UPLOADS_DIR, `${tempBase}.%(ext)s`);

    try {
      await downloadWithYtDlp(sourceUrl, templatePath, { formatId, mode });
      let finalPath = expectedPath;
      if (!fs.existsSync(finalPath)) {
        const match = fs.readdirSync(UPLOADS_DIR).find(f => f.startsWith(tempBase + '.'));
        if (match) finalPath = path.join(UPLOADS_DIR, match);
      }
      if (!fs.existsSync(finalPath)) {
        return res.status(500).json({ error: 'Downloaded media file was not generated' });
      }

      const stat = fs.statSync(finalPath);
      const finalExt = path.extname(finalPath).replace('.', '') || ext;
      const finalFilename = sanitizeDownloadFilename(typeof req.query.filename === 'string' ? req.query.filename : 'twitsticker-media', finalExt);
      const contentType = finalExt === 'mp3' ? 'audio/mpeg' : (finalExt === 'webm' ? 'video/webm' : 'video/mp4');

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Content-Disposition', `attachment; filename="${finalFilename}"`);
      res.setHeader('Cache-Control', 'no-store');

      const stream = fs.createReadStream(finalPath);
      const cleanup = () => {
        try { if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath); } catch (e) {}
      };
      stream.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).end();
      });
      res.on('close', cleanup);
      stream.pipe(res);
      return;
    } catch (err) {
      try {
        fs.readdirSync(UPLOADS_DIR)
          .filter(f => f.startsWith(tempBase + '.'))
          .forEach(f => { try { fs.unlinkSync(path.join(UPLOADS_DIR, f)); } catch (e) {} });
      } catch (e) {}
      console.error('[Media Download] yt-dlp error:', err.message);
      return res.status(500).json({ error: err.message || 'Failed to prepare media download' });
    }
  }

  // Path B: Direct progressive stream proxy with attachment headers
  if (!directUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  return streamRemoteMedia(req, res, directUrl, { extHint: requestedExt, filename });
});

// 2. Convert to WhatsApp sticker
app.post('/api/convert', rateLimit({ windowMs: 60 * 1000, max: 15, proMax: 60, message: 'Too many conversion requests. Please wait a moment.' }), uploadSingleMedia, async (req, res) => {
  let tempUploadedFile = null;
  let tempUploadedSoundFile = null;
  let claim = { undo() {} };
  try {
    if (req.soundFile) {
      tempUploadedSoundFile = req.soundFile.path;
    }
    const isPro = Boolean(req.user && req.user.isPro);

    let inputSource = null;
    let inputKey = null;

    if (req.file) {
      inputSource = req.file.path;
      tempUploadedFile = req.file.path;
      try {
        inputKey = fingerprintUploadedFile(req.file.path);
      } catch (e) {
        inputKey = 'upload_' + Date.now();
      }
    } else if (typeof req.body.videoUrl === 'string' && req.body.videoUrl) {
      inputSource = req.body.videoUrl.trim();
      // If client passed /api/proxy-media?url=..., extract the real target URL
      if (inputSource.includes('/api/proxy-media?url=')) {
        try {
          const u = new URL(inputSource, 'http://localhost');
          const unwrapped = u.searchParams.get('url');
          if (unwrapped) inputSource = unwrapped;
        } catch (e) {}
      }
      const sample = inputSource.match(/^\/samples\/([\w-]+\.\w+)$/);
      if (sample) {
        // The only files on this server that may be converted are the bundled samples
        inputSource = path.join(PUBLIC_DIR, 'samples', sample[1]);
        if (!fs.existsSync(inputSource)) return res.status(400).json({ error: 'Sample not found' });
      } else {
        try {
          await assertPublicUrl(inputSource);
        } catch (e) {
          return res.status(400).json({ error: e.message });
        }
      }
      inputKey = inputSource;
    } else {
      return res.status(400).json({ error: 'No video source provided (videoUrl or file upload required)' });
    }

    const startTime = Math.max(0, parseFloat(req.body.startTime) || 0);
    const maxAllowedDuration = isPro ? 6.0 : 3.5;
    const requestedDuration = parseFloat(req.body.duration) || 3.0;
    const duration = Math.min(Math.max(0.5, requestedDuration), maxAllowedDuration);

    const maxAllowedFps = isPro ? 20 : 14;
    const requestedFps = parseInt(req.body.fps, 10) || 14;
    const fps = Math.min(Math.max(8, requestedFps), maxAllowedFps);

    const quality = parseInt(req.body.quality, 10) || (isPro ? 78 : 70);
    const fitMode = req.body.fitMode === 'crop' ? 'crop' : 'fit';
    const speed = parseFloat(req.body.speed) || 1.0;

    // Pro Creative Effects & Sticker Sound
    const allowedLoops = ['normal', 'reverse', 'boomerang'];
    const requestedLoop = allowedLoops.includes(req.body.loopMode) ? req.body.loopMode : 'normal';
    const allowedBorders = ['none', 'white', 'rounded', 'circle'];
    const requestedBorder = allowedBorders.includes(req.body.borderStyle) ? req.body.borderStyle : 'none';
    const requestedOverlayText = String(req.body.overlayText || '').trim().slice(0, 60);
    const allowedPositions = ['top', 'center', 'bottom'];
    const textPosition = allowedPositions.includes(req.body.textPosition) ? req.body.textPosition : 'bottom';
    const allowedColors = ['white', 'yellow', 'green', 'pink'];
    const textColor = allowedColors.includes(req.body.textColor) ? req.body.textColor : 'white';
    const requestedSound =
      req.body.includeSound === true ||
      req.body.includeSound === 'true' ||
      req.body.includeSound === '1' ||
      Boolean(req.soundFile);

    if (requestedSound && !isPro) {
      return res.status(403).json({
        error: 'Stickers with sound require GifSticker Pro.',
        code: 'PRO_REQUIRED'
      });
    }

    const usesProEffects =
      requestedLoop !== 'normal' ||
      requestedBorder !== 'none' ||
      requestedOverlayText.length > 0;

    if (usesProEffects && !isPro) {
      return res.status(403).json({
        error: 'Creative studio effects (text overlays, borders, boomerang/reverse) require GifSticker Pro.',
        code: 'PRO_REQUIRED'
      });
    }

    const loopMode = isPro ? requestedLoop : 'normal';
    const borderStyle = isPro ? requestedBorder : 'none';
    const overlayText = isPro ? requestedOverlayText : '';
    const includeSound = Boolean(isPro && requestedSound);
    let soundKey = 'none';
    if (includeSound) {
      if (req.soundFile) {
        try {
          soundKey = fingerprintUploadedFile(req.soundFile.path);
        } catch (e) {
          soundKey = 'sound_' + Date.now();
        }
      } else {
        soundKey = 'source';
      }
    }

    let emojis = ['🔥', '✨'];
    if (req.body.emojis) {
      if (Array.isArray(req.body.emojis)) emojis = req.body.emojis;
      else emojis = String(req.body.emojis).split(/[\s,]+/).filter(Boolean);
    }

    // Custom EXIF pack name & author are Pro-only; free users get default TwitSticker branding
    const metadata = {
      packName: isPro ? ((req.body.packName || '').trim() || 'TwitSticker') : 'TwitSticker',
      author: isPro ? ((req.body.author || '').trim() || 'gifsticker.site') : 'gifsticker.site',
      emojis: emojis.slice(0, 3)
    };

    // Compute deterministic cache key / sticker ID
    const stickerId = computeStickerCacheId({
      inputKey,
      startTime,
      duration,
      fps,
      quality,
      fitMode,
      speed,
      loopMode,
      borderStyle,
      overlayText,
      textPosition,
      textColor,
      includeSound,
      soundKey,
      metadata
    });

    // Enforce the daily free sticker limit (unlimited for Pro). Making the same sticker again is free.
    claim = claimSticker(req, stickerId);
    if (!claim.ok) {
      const quota = getQuota(req);
      return res.status(429).json(quota.networkLimited ? {
        error: 'Too many free stickers were made from your network today. Sign in with a confirmed email address to get your own daily stickers.',
        code: 'NETWORK_LIMIT_REACHED',
        quota
      } : {
        error: `You've used all ${FREE_DAILY_LIMIT} free stickers for today. Upgrade to GifSticker Pro for unlimited stickers!`,
        code: 'DAILY_LIMIT_REACHED',
        quota
      });
    }

    const outputFilename = `${stickerId}.webp`;
    const outputPath = path.join(STICKERS_DIR, outputFilename);
    const packPath = path.join(STICKERS_DIR, `${stickerId}.wastickers`);
    const soundFilename = `${stickerId}.opus`;
    const soundPath = path.join(STICKERS_DIR, soundFilename);
    const metaFile = path.join(STICKERS_DIR, `${stickerId}.json`);

    const stickerUrl = `/stickers/${outputFilename}`;
    const downloadUrl = `/api/stickers/${stickerId}/download`;
    const packUrl = `/api/stickers/${stickerId}/pack`;
    const soundStaticUrl = `/stickers/${soundFilename}`;
    const soundDownloadUrl = `/api/stickers/${stickerId}/sound`;
    const shareUrl = `https://gifsticker.site/sticker/${stickerId}`;

    // 1. FAST PATH: Server-Side Cache Hit (Instant response, zero FFmpeg/CPU)
    if (fs.existsSync(outputPath) && fs.existsSync(packPath)) {
      try {
        const stat = fs.statSync(outputPath);
        if (stat.size > 1000) {
          touchCachedFiles(stickerId);
          const quota = getQuota(req);
          const hasSound = includeSound && fs.existsSync(soundPath) && fs.statSync(soundPath).size > 64;
          const soundStat = hasSound ? fs.statSync(soundPath) : null;
          let soundSkippedReason = null;
          if (includeSound && !hasSound && fs.existsSync(metaFile)) {
            try {
              const cachedMeta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
              soundSkippedReason = cachedMeta.soundSkippedReason || null;
            } catch (e) {}
          }
          console.log(`[CACHE HIT] Delivering cached sticker ${stickerId} for ${inputKey.slice(0, 50)}...`);
          return res.json({
            success: true,
            cached: true,
            stickerId,
            url: stickerUrl,
            downloadUrl,
            packUrl,
            shareUrl,
            hasSound,
            soundUrl: hasSound ? soundStaticUrl : null,
            soundDownloadUrl: hasSound ? soundDownloadUrl : null,
            soundSizeBytes: soundStat ? soundStat.size : 0,
            soundSizeKb: soundStat ? parseFloat((soundStat.size / 1024).toFixed(1)) : 0,
            soundSkippedReason,
            sizeBytes: stat.size,
            sizeKb: parseFloat((stat.size / 1024).toFixed(1)),
            isCompliant: stat.size <= 500 * 1024,
            maxLimitKb: 500,
            dimensions: '512x512',
            metadata,
            quota
          });
        }
      } catch (cacheErr) {
        console.warn('Cache verification notice:', cacheErr.message);
      }
    }

    // 2. IN-FLIGHT DEDUPLICATION: Join existing active conversion if already running
    if (inFlightConversions.has(stickerId)) {
      console.log(`[IN-FLIGHT JOIN] Joining active conversion for sticker ${stickerId}`);
      const result = await inFlightConversions.get(stickerId);
      touchCachedFiles(stickerId);
      const quota = getQuota(req);
      const hasSound = Boolean(result.hasSound);
      return res.json({
        success: true,
        cached: true,
        stickerId,
        url: stickerUrl,
        downloadUrl,
        packUrl,
        shareUrl,
        hasSound,
        soundUrl: hasSound ? soundStaticUrl : null,
        soundDownloadUrl: hasSound ? soundDownloadUrl : null,
        soundSizeBytes: result.soundSizeBytes || 0,
        soundSizeKb: result.soundSizeKb || 0,
        soundSkippedReason: result.soundSkippedReason || null,
        sizeBytes: result.sizeBytes,
        sizeKb: result.sizeKb,
        isCompliant: result.isCompliant,
        maxLimitKb: 500,
        dimensions: '512x512',
        metadata,
        quota
      });
    }

    // 3. EXECUTE CONVERSION: Enqueue task (Pro users get priority lane)
    const qStatus = conversionQueue.getStatus();
    console.log(`Starting sticker conversion [${isPro ? 'PRO' : 'FREE'}]: source=${inputSource.slice(0, 50)}... [${startTime}s - ${startTime + duration}s] sound=${includeSound} (queue: ${qStatus.queued} waiting)`);

    const conversionPromise = conversionQueue.enqueue(() => convertToSticker({
      inputSource,
      outputPath,
      startTime,
      duration,
      fps,
      quality,
      fitMode,
      speed,
      loopMode,
      borderStyle,
      overlayText,
      textPosition,
      textColor,
      includeSound,
      soundSource: (isPro && req.soundFile) ? req.soundFile.path : null,
      isPro,
      metadata
    }), { priority: isPro ? 1 : 0 });

    inFlightConversions.set(stickerId, conversionPromise);

    let result;
    try {
      result = await conversionPromise;
    } finally {
      inFlightConversions.delete(stickerId);
    }

    const hasSound = Boolean(result.hasSound);

    // Persist sticker metadata for direct link sharing & info lookup
    try {
      fs.writeFileSync(metaFile, JSON.stringify({
        stickerId,
        sizeKb: result.sizeKb,
        sizeBytes: result.sizeBytes,
        isCompliant: result.isCompliant,
        hasSound,
        soundSizeKb: result.soundSizeKb || 0,
        soundSizeBytes: result.soundSizeBytes || 0,
        soundSkippedReason: result.soundSkippedReason || null,
        metadata,
        createdAt: Date.now()
      }));
    } catch (metaErr) {
      console.warn('Could not write metadata JSON:', metaErr);
    }

    const quota = getQuota(req);

    res.json({
      success: true,
      cached: false,
      stickerId,
      url: stickerUrl,
      downloadUrl,
      packUrl,
      shareUrl,
      hasSound,
      soundUrl: hasSound ? soundStaticUrl : null,
      soundDownloadUrl: hasSound ? soundDownloadUrl : null,
      soundSizeBytes: result.soundSizeBytes || 0,
      soundSizeKb: result.soundSizeKb || 0,
      soundSkippedReason: result.soundSkippedReason || null,
      sizeBytes: result.sizeBytes,
      sizeKb: result.sizeKb,
      isCompliant: result.isCompliant,
      maxLimitKb: 500,
      dimensions: '512x512',
      metadata,
      quota
    });
  } catch (err) {
    claim.undo(); // a sticker that couldn't be made doesn't use up the allowance
    console.error('Conversion error:', err);
    if (err.status === 429) {
      res.set('Retry-After', '10');
      return res.status(429).json({ error: err.message });
    }
    res.status(500).json({ error: err.message || 'Sticker conversion failed' });
  } finally {
    // Clean up temporary uploads
    if (tempUploadedFile && fs.existsSync(tempUploadedFile)) {
      try {
        fs.unlinkSync(tempUploadedFile);
      } catch (e) {}
    }
    if (tempUploadedSoundFile && fs.existsSync(tempUploadedSoundFile)) {
      try {
        fs.unlinkSync(tempUploadedSoundFile);
      } catch (e) {}
    }
  }
});

// Sticker IDs are always 24 hex characters; anything else never reaches the file system
app.param('id', (req, res, next, id) => {
  if (/^[a-f0-9]{24}$/.test(id)) return next();
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Sticker not found' });
  return res.redirect('/?notfound=1');
});

// 3. Download Sticker endpoint
app.get('/api/stickers/:id/download', (req, res) => {
  const { id } = req.params;
  const stickerPath = path.resolve(STICKERS_DIR, `${id}.webp`);

  if (!fs.existsSync(stickerPath)) {
    return res.status(404).json({ error: 'Sticker not found' });
  }

  touchCachedFiles(id);
  const stat = fs.statSync(stickerPath);
  res.writeHead(200, {
    'Content-Type': 'image/webp',
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename="whatsapp-sticker-${id.slice(0, 8)}.webp"`
  });

  const readStream = fs.createReadStream(stickerPath);
  readStream.pipe(res);
});

// 3.1 Download .wastickers Pack endpoint (for 1-tap WhatsApp mobile import)
app.get('/api/stickers/:id/pack', (req, res) => {
  const { id } = req.params;
  const packPath = path.resolve(STICKERS_DIR, `${id}.wastickers`);

  if (!fs.existsSync(packPath)) {
    return res.status(404).json({ error: 'Sticker pack not found' });
  }

  touchCachedFiles(id);
  const stat = fs.statSync(packPath);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename="sticker-pack-${id.slice(0, 8)}.wastickers"`
  });

  const readStream = fs.createReadStream(packPath);
  readStream.pipe(res);
});

// 3.1b Download Sticker Sound (.opus) endpoint (Pro feature)
app.get('/api/stickers/:id/sound', (req, res) => {
  const { id } = req.params;
  const soundPath = path.resolve(STICKERS_DIR, `${id}.opus`);

  if (!fs.existsSync(soundPath)) {
    return res.status(404).json({ error: 'Sticker sound not found' });
  }

  touchCachedFiles(id);
  const stat = fs.statSync(soundPath);
  res.writeHead(200, {
    'Content-Type': 'audio/ogg',
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `attachment; filename="sticker-sound-${id.slice(0, 8)}.opus"`
  });

  const readStream = fs.createReadStream(soundPath);
  readStream.pipe(res);
});

// 3.2 Get Sticker Metadata for Shared Link
app.get('/api/stickers/:id/info', (req, res) => {
  const { id } = req.params;
  const stickerPath = path.resolve(STICKERS_DIR, `${id}.webp`);
  if (!fs.existsSync(stickerPath)) {
    return res.status(404).json({ error: 'Sticker not found' });
  }

  touchCachedFiles(id);
  const stat = fs.statSync(stickerPath);
  const soundPath = path.resolve(STICKERS_DIR, `${id}.opus`);
  const hasSound = fs.existsSync(soundPath) && fs.statSync(soundPath).size > 64;
  const soundStat = hasSound ? fs.statSync(soundPath) : null;
  const metaPath = path.resolve(STICKERS_DIR, `${id}.json`);
  let metadata = { packName: 'TwitSticker', author: 'gifsticker.site', emojis: ['🔥', '✨'] };
  if (fs.existsSync(metaPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (data.metadata) metadata = data.metadata;
    } catch (e) {}
  }

  res.json({
    success: true,
    stickerId: id,
    url: `/stickers/${id}.webp`,
    downloadUrl: `/api/stickers/${id}/download`,
    packUrl: `/api/stickers/${id}/pack`,
    hasSound,
    soundUrl: hasSound ? `/stickers/${id}.opus` : null,
    soundDownloadUrl: hasSound ? `/api/stickers/${id}/sound` : null,
    soundSizeBytes: soundStat ? soundStat.size : 0,
    soundSizeKb: soundStat ? parseFloat((soundStat.size / 1024).toFixed(1)) : 0,
    shareUrl: `https://gifsticker.site/sticker/${id}`,
    sizeBytes: stat.size,
    sizeKb: parseFloat((stat.size / 1024).toFixed(1)),
    isCompliant: stat.size <= 500 * 1024,
    metadata
  });
});

// 3.3 Public Shareable Sticker Landing Page (Rich Social Meta & OpenGraph)
app.get(['/sticker/:id', '/s/:id'], (req, res) => {
  const { id } = req.params;
  const stickerPath = path.resolve(STICKERS_DIR, `${id}.webp`);
  if (!fs.existsSync(stickerPath)) {
    return res.redirect('/?notfound=1');
  }

  touchCachedFiles(id);
  try {
    const baseHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
    const absoluteStickerUrl = `https://gifsticker.site/stickers/${id}.webp`;
    const shareUrl = `https://gifsticker.site/sticker/${id}`;

    // Read metadata if available
    const metaPath = path.resolve(STICKERS_DIR, `${id}.json`);
    let title = 'WhatsApp Animated Sticker | GifSticker';
    let desc = 'Check out this animated WhatsApp sticker! Tap to view, download, or add directly to WhatsApp.';
    if (fs.existsSync(metaPath)) {
      try {
        const info = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (info.metadata && info.metadata.packName) {
          title = `${info.metadata.packName} - WhatsApp Sticker | GifSticker`;
        }
      } catch (e) {}
    }

    const html = renderSharedStickerPage(baseHtml, {
      title,
      desc,
      absoluteStickerUrl,
      shareUrl
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (e) {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  }
});

// 4. Sample clips endpoint
app.get('/api/samples', (req, res) => {
  const samples = [
    {
      id: 'sample-bars',
      title: 'Retro TV Color Bars',
      url: '/samples/sample-bars.mp4',
      badge: 'Test Source',
      author: 'SMPTE Colors'
    },
    {
      id: 'sample-testsrc',
      title: 'Vintage Test Card Loop',
      url: '/samples/sample-testsrc.mp4',
      badge: 'Animated Pattern',
      author: 'Pattern Gen'
    },
    {
      id: 'sample-mandelbrot',
      title: 'Infinite Fractal Zoom',
      url: '/samples/sample-mandelbrot.mp4',
      badge: 'Hypnotic',
      author: 'Mandelbrot Loop'
    },
    {
      id: 'sample-earth',
      title: 'Rotating Planet Earth',
      url: '/samples/sample-earth.gif',
      badge: 'Classic GIF',
      author: 'Wikimedia Commons'
    }
  ];
  res.json({ samples });
});

// Health Check endpoint with memory & queue stats for monitoring
app.get('/api/health', (req, res) => {
  const mem = process.memoryUsage();
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    queue: conversionQueue.getStatus(),
    memory: {
      rssMb: Math.round(mem.rss / 1024 / 1024),
      heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
      heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024)
    },
    timestamp: new Date().toISOString()
  });
});

// Network Info endpoint
app.get('/api/network-info', (req, res) => {
  const addresses = getNetworkAddresses();
  res.json({
    port: PORT,
    localUrl: `http://localhost:${PORT}`,
    networkAddresses: addresses,
    primaryUrl: addresses.length > 0 ? addresses[0].url : `http://localhost:${PORT}`
  });
});

// Cleanup old stickers and temporary uploads periodically (every 5 minutes)
const STICKER_RETENTION_MS = Math.max(1, parseInt(process.env.STICKER_RETENTION_HOURS || '168', 10)) * 60 * 60 * 1000;
const MAX_STICKER_STORAGE_BYTES = Math.max(50, parseInt(process.env.MAX_STICKER_STORAGE_MB || '1024', 10)) * 1024 * 1024;
const TEMP_FILE_MAX_AGE_MS = 15 * 60 * 1000;

async function listFiles(dir) {
  const names = (await fs.promises.readdir(dir)).filter(name => name !== '.gitkeep');
  const files = await Promise.all(names.map(async name => {
    const filePath = path.join(dir, name);
    const stats = await fs.promises.stat(filePath).catch(() => null);
    return stats && stats.isFile() ? { name, filePath, size: stats.size, usedAt: stats.mtimeMs } : null;
  }));
  return files.filter(Boolean);
}

const removeFiles = files => Promise.all(files.map(f => fs.promises.unlink(f.filePath).catch(() => {})));

/**
 * Keeps stickers (and so shared links) for a week after their last use, or less if the disk allowance runs out,
 * in which case the longest-unused stickers go first.
 */
async function cleanStickers() {
  const now = Date.now();
  const stickers = new Map(); // sticker ID -> its files
  const leftovers = [];
  for (const file of await listFiles(STICKERS_DIR)) {
    const match = file.name.match(/^([a-f0-9]{24})\.(webp|wastickers|json|opus)$/);
    if (!match) {
      if (now - file.usedAt > TEMP_FILE_MAX_AGE_MS) leftovers.push(file);
      continue;
    }
    if (!stickers.has(match[1])) stickers.set(match[1], { files: [], size: 0, usedAt: 0 });
    const sticker = stickers.get(match[1]);
    sticker.files.push(file);
    sticker.size += file.size;
    sticker.usedAt = Math.max(sticker.usedAt, file.usedAt);
  }

  let total = 0;
  const expired = [];
  for (const sticker of [...stickers.values()].sort((a, b) => b.usedAt - a.usedAt)) {
    total += sticker.size;
    if (now - sticker.usedAt > STICKER_RETENTION_MS || total > MAX_STICKER_STORAGE_BYTES) expired.push(...sticker.files);
  }
  await removeFiles([...leftovers, ...expired]);
}

async function cleanUploads() {
  const now = Date.now();
  await removeFiles((await listFiles(UPLOADS_DIR)).filter(f => now - f.usedAt > TEMP_FILE_MAX_AGE_MS));
}

setInterval(() => {
  cleanStickers().catch(err => console.warn('[Cleanup] Stickers:', err.message));
  cleanUploads().catch(err => console.warn('[Cleanup] Uploads:', err.message));
}, 5 * 60 * 1000);

app.listen(PORT, HOST, () => {
  console.log(`\n==================================================`);
  console.log(`🚀 GifSticker Server is running!`);
  console.log(`--------------------------------------------------`);
  console.log(`• Local:   http://localhost:${PORT}`);
  const addresses = getNetworkAddresses();
  addresses.forEach(addr => {
    console.log(`• Network (${addr.interface}): ${addr.url}`);
  });
  console.log(`==================================================\n`);
});
