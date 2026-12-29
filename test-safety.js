// Checks link safety, free limits and shared links against real running servers. Uses only localhost.
const assert = require('assert');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const sharp = require('sharp');
const { isPrivateAddress, safeMediaType, assertPublicUrl } = require('./services/safeFetch');

const GIF = fs.readFileSync(path.join(__dirname, 'public/samples/sample-earth.gif'));
const FILES = {
  '/page.html': ['text/html', '<script>alert(1)</script>'],
  '/image.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
  '/image.gif': ['image/gif', GIF],
  '/image-without-type.gif': ['application/octet-stream', GIF]
};
const fileServer = http.createServer((req, res) => {
  if (req.url === '/redirect-to-file') return res.writeHead(302, { Location: 'file:///etc/passwd' }).end();
  if (req.url === '/redirect-to-gif') return res.writeHead(302, { Location: '/image.gif' }).end();
  const [type, body] = FILES[req.url] || ['text/plain', 'not found'];
  res.writeHead(FILES[req.url] ? 200 : 404, { 'Content-Type': type }).end(body);
});

const children = [];
async function startServer(port, env) {
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, stdio: 'ignore', env: { ...process.env, PORT: String(port), RENDER: '', NODE_ENV: 'test', ...env } });
  children.push(child);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return base; } catch (e) {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`server on ${port} did not start`);
}

/** One browser: keeps its cookie. */
function visitor(base, headers = {}) {
  let cookie = '';
  return async (url, body) => {
    const isForm = body instanceof FormData;
    const res = await fetch(base + url, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: { ...headers, ...(cookie && { cookie }), ...(body && !isForm && { 'Content-Type': 'application/json' }) },
      body: isForm ? body : body && JSON.stringify(body)
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return res;
  };
}
const proxied = url => `/api/proxy-media?url=${encodeURIComponent(url)}`;

(async () => {
  console.log('--- Safety & Limits Test ---');
  await new Promise(r => fileServer.listen(0, '127.0.0.1', r));
  const files = `http://127.0.0.1:${fileServer.address().port}`;
  const [strict, relaxed] = await Promise.all([
    startServer(3097, { ALLOW_PRIVATE_MEDIA_HOSTS: '' }),
    startServer(3098, { ALLOW_PRIVATE_MEDIA_HOSTS: '1', FREE_DAILY_LIMIT: '2', FREE_DAILY_IP_LIMIT: '3' })
  ]);

  const tests = {
    'private and internal addresses are recognised'() {
      for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) {
        assert(isPrivateAddress(ip), ip);
      }
      for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert(!isPrivateAddress(ip), ip);
    },
    async 'links to this server\'s own network are refused everywhere'() {
      const port = fileServer.address().port;
      const urls = [`${files}/image.gif`, `http://localhost:${port}/image.gif`, `http://2130706433:${port}/image.gif`, `http://0x7f.1:${port}/image.gif`, `http://[::ffff:127.0.0.1]:${port}/image.gif`, 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd'];
      const get = visitor(strict);
      for (const url of urls) {
        assert.strictEqual((await get(proxied(url))).status, 400, `proxy ${url}`);
        assert.strictEqual((await get('/api/convert', { videoUrl: url })).status, 400, `convert ${url}`);
        assert((await get('/api/extract', { url })).status >= 400, `extract ${url}`);
        await assert.rejects(assertPublicUrl(url), undefined, url);
      }
    },
    async 'the media proxy only passes on images, video and sound'() {
      const get = visitor(relaxed);
      assert.strictEqual((await get(proxied(`${files}/page.html`))).status, 415);
      assert.strictEqual((await get(proxied(`${files}/image.svg`))).status, 415);
      assert((await get(proxied(`${files}/redirect-to-file`))).status >= 400);
      for (const file of ['image.gif', 'image-without-type.gif', 'redirect-to-gif']) {
        const res = await get(proxied(`${files}/${file}`));
        assert.strictEqual(res.status, 200, file);
        assert.strictEqual(res.headers.get('content-type'), 'image/gif', file);
        assert.match(res.headers.get('content-security-policy'), /sandbox/);
        assert.strictEqual((await res.arrayBuffer()).byteLength, GIF.length, file);
      }
      assert.strictEqual(safeMediaType('text/javascript', 'https://a.test/x.gif'), null);
      assert.strictEqual(safeMediaType('IMAGE/SVG+XML; charset=utf-8'), null);
    },
    async 'files outside the samples folder cannot be converted'() {
      const get = visitor(strict);
      for (const videoUrl of ['/../server.js', '/samples/../../package.json', '/samples/..\\..\\logo.png', '/logo.png', 'C:\\Windows\\win.ini', 'concat:/etc/passwd', '//127.0.0.1/x.gif']) {
        assert.strictEqual((await get('/api/convert', { videoUrl })).status, 400, videoUrl);
      }
    },
    async 'uploaded playlists and web pages are not opened as video'() {
      const get = visitor(relaxed);
      for (const text of [`#EXTM3U\n#EXTINF:1,\n${files}/image.gif\n`, `ffconcat version 1.0\nfile '${files}/image.gif'\n`, '<html></html>']) {
        const form = new FormData();
        form.append('mediaFile', new Blob([text], { type: 'video/mp4' }), 'clip.mp4');
        const res = await get('/api/convert', form);
        assert.strictEqual(res.status, 500);
        assert.match((await res.json()).error, /not a GIF, video or image/);
      }
      assert.strictEqual((await (await get('/api/quota')).json()).used, 0, 'failed stickers must not use up the allowance');
    },
    async 'free stickers: repeats are free, limits are per device, and one network has a cap'() {
      const make = (get, emoji) => get('/api/convert', { videoUrl: '/samples/sample-earth.gif', duration: 1, emojis: [emoji] });
      const first = visitor(relaxed);
      await first('/api/quota');
      for (let i = 0; i < 4; i++) assert.strictEqual((await make(first, '😀')).status, 200, `repeat ${i}`);
      assert.strictEqual((await (await first('/api/quota')).json()).used, 1);
      assert.strictEqual((await make(first, '😎')).status, 200);
      const blocked = await make(first, '🥳');
      assert.strictEqual(blocked.status, 429);
      assert.strictEqual((await blocked.json()).code, 'DAILY_LIMIT_REACHED');

      const second = visitor(relaxed, { 'X-Forwarded-For': '203.0.113.9' });
      await second('/api/quota');
      assert.strictEqual((await make(second, '🥳')).status, 200, 'another device on the network has its own stickers');
      const third = visitor(relaxed, { 'X-Forwarded-For': '203.0.113.10', 'CF-Connecting-IP': '203.0.113.11' });
      await third('/api/quota');
      const capped = await make(third, '🤖');
      assert.strictEqual(capped.status, 429, 'a new cookie or a faked address must not reset the network cap');
      assert.strictEqual((await capped.json()).code, 'NETWORK_LIMIT_REACHED');
    },
    async 'looking up links does not use up conversions'() {
      const get = visitor(strict);
      await get('/api/quota');
      const statuses = [];
      for (let i = 0; i < 80; i++) statuses.push((await get('/api/extract', { url: 'not a link' })).status);
      assert(statuses.includes(429), 'lookups are limited');
      assert.strictEqual((await get('/api/convert', { videoUrl: '/samples/sample-earth.gif', duration: 1, emojis: ['😀'] })).status, 200);
    },
    async 'still photos become stickers WhatsApp accepts in an animated pack'() {
      const photo = await sharp({ create: { width: 600, height: 400, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 1 } } }).png().toBuffer();
      const form = new FormData();
      form.append('mediaFile', new Blob([photo, crypto.randomBytes(8)], { type: 'image/png' }), 'photo.png');
      const get = visitor(strict);
      const { url } = await (await get('/api/convert', form)).json();
      const sticker = Buffer.from(await (await get(url)).arrayBuffer());
      const info = await sharp(sticker).metadata();
      assert.deepStrictEqual([info.pages, info.width, info.pageHeight ?? info.height], [2, 512, 512]);
      assert(sticker[20] & 0x02, 'animation flag');
      const frames = await Promise.all([0, 1].map(page => sharp(sticker, { page }).raw().toBuffer()));
      assert(frames[0].equals(frames[1]), 'the added frame must not change the picture');
      const { data, info: raw } = await sharp(sticker, { page: 1 }).raw().toBuffer({ resolveWithObject: true });
      const middle = (256 * raw.width + 256) * raw.channels;
      assert(data[middle] > 150 && data[middle + 1] < 90, 'the photo is visible');
    },
    async 'expired and invalid sticker links lead to a clear message'() {
      const get = visitor(strict);
      for (const id of [crypto.randomBytes(12).toString('hex'), 'nope', '..%2f..%2fserver']) {
        const page = await get(`/sticker/${id}`);
        assert.strictEqual(page.status, 302, id);
        assert.strictEqual(page.headers.get('location'), '/?notfound=1');
        assert.strictEqual((await get(`/api/stickers/${id}/info`)).status, 404);
      }
    },
    async 'pages carry security headers and account routes need a login'() {
      const get = visitor(strict, { 'X-Forwarded-Proto': 'https' });
      const home = await get('/');
      assert.strictEqual(home.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'self'/);
      assert.match(home.headers.get('strict-transport-security'), /max-age=\d+/);
      for (const url of ['/api/auth/delete-account', '/api/billing/paystack/verify']) {
        assert([401, 503].includes((await get(url, { confirm: true })).status), url);
      }
    }
  };

  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    let error = null;
    try { await run(); } catch (e) { error = e; }
    if (error) failed++;
    console.log(`${error ? '✗' : '✓'} ${name}${error ? `\n    ${error.stack}` : ''}`);
  }
  return failed;
})().catch(err => { console.error(err); return 1; }).then(failed => {
  children.forEach(child => child.kill());
  fileServer.close();
  process.exit(failed ? 1 : 0);
});
