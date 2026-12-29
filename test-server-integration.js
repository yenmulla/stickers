const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

async function wait(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    }).on('error', reject);
  });
}

function httpPostJson(url, postData) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(postData);
    const parsed = new URL(url);
    const options = {
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function runIntegrationTest() {
  console.log('--- GifSticker Server Integration Test ---');
  const serverProcess = spawn('node', ['server.js'], {
    cwd: __dirname,
    // This test converts a GIF served from localhost, which is blocked for visitors' links
    env: { ...process.env, PORT: '3099', ALLOW_PRIVATE_MEDIA_HOSTS: '1' }
  });

  serverProcess.stdout.on('data', d => console.log('[Server stdout]:', d.toString().trim()));
  serverProcess.stderr.on('data', d => console.error('[Server stderr]:', d.toString().trim()));

  // Wait for server to bind port
  let serverReady = false;
  for (let i = 0; i < 60; i++) {
    await wait(500);
    try {
      const res = await httpGet('http://localhost:3099/');
      if (res.status === 200) {
        serverReady = true;
        break;
      }
    } catch (e) {}
  }

  if (!serverReady) {
    serverProcess.kill();
    throw new Error('Server failed to start within timeout');
  }

  console.log('✅ Server started on port 3099');

  try {
    // 1. Test Static files
    const home = await httpGet('http://localhost:3099/');
    console.log('GET / -> Status:', home.status, 'HTML length:', home.body.length);
    if (!home.body.includes('GifSticker')) throw new Error('Missing GifSticker title in homepage');

    // 1b. Test Android App Links proof file (must be JSON, served without a redirect)
    const linksRes = await httpGet('http://localhost:3099/.well-known/assetlinks.json');
    console.log('GET /.well-known/assetlinks.json -> Status:', linksRes.status);
    if (linksRes.status !== 200 || !/^application\/json/.test(linksRes.headers['content-type'])) throw new Error('assetlinks.json not served as JSON');
    const { target } = JSON.parse(linksRes.body)[0];
    if (target.package_name !== 'com.twitsticker.app') throw new Error('Wrong package in assetlinks.json');
    if (!target.sha256_cert_fingerprints.every(f => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f))) throw new Error('Malformed certificate fingerprint');

    // 1c. Payment return page must exist (it avoids "/", which the Android app claims)
    const payReturn = await httpGet('http://localhost:3099/index.html?pro=paystack');
    if (payReturn.status !== 200) throw new Error('Payment return page missing');

    // 2. Test Samples endpoint
    const samplesRes = await httpGet('http://localhost:3099/api/samples');
    const { samples } = JSON.parse(samplesRes.body);
    console.log(`GET /api/samples -> Status: ${samplesRes.status}, count: ${samples.length}`);
    if (samples.length === 0) throw new Error('No samples returned');

    // Verify all sample URLs exist
    for (const sample of samples) {
      const fileRes = await httpGet(`http://localhost:3099${sample.url}`);
      console.log(`Sample ${sample.id} (${sample.url}) -> Status: ${fileRes.status}`);
      if (fileRes.status !== 200) throw new Error(`Sample file missing: ${sample.url}`);
    }

    // 3. Test Network info & Health endpoints
    const netRes = await httpGet('http://localhost:3099/api/network-info');
    console.log('GET /api/network-info -> Status:', netRes.status);
    const healthRes = await httpGet('http://localhost:3099/healthz');
    console.log('GET /healthz -> Status:', healthRes.status);
    if (healthRes.status !== 200) throw new Error('Health check failed');

    // 4. Test Conversion endpoint
    console.log('Testing conversion of /samples/sample-bars.mp4 ...');
    const convRes = await httpPostJson('http://localhost:3099/api/convert', {
      videoUrl: '/samples/sample-bars.mp4',
      startTime: 0,
      duration: 1.5,
      fps: 12,
      quality: 60,
      packName: 'Automated Test',
      author: 'Tester',
      emojis: '🔥 ⚡'
    });

    console.log('POST /api/convert -> Status:', convRes.status);
    const convData = JSON.parse(convRes.body);
    console.log('Conversion result:', {
      success: convData.success,
      stickerId: convData.stickerId,
      sizeKb: convData.sizeKb,
      isCompliant: convData.isCompliant
    });

    if (!convData.success || !convData.stickerId) throw new Error('Conversion failed');

    // 4.1 Test Server-Side Cache Hit on repeat request
    console.log('Testing second conversion (cache hit) of /samples/sample-bars.mp4 ...');
    const startCacheTime = Date.now();
    const convCacheRes = await httpPostJson('http://localhost:3099/api/convert', {
      videoUrl: '/samples/sample-bars.mp4',
      startTime: 0,
      duration: 1.5,
      fps: 12,
      quality: 60,
      packName: 'Automated Test',
      author: 'Tester',
      emojis: '🔥 ⚡'
    });
    const cacheElapsed = Date.now() - startCacheTime;
    const convCacheData = JSON.parse(convCacheRes.body);
    console.log(`Cache response in ${cacheElapsed}ms:`, {
      cached: convCacheData.cached,
      stickerId: convCacheData.stickerId,
      sizeKb: convCacheData.sizeKb
    });

    if (!convCacheData.cached) throw new Error('Expected cached: true on repeat conversion');
    if (convCacheData.stickerId !== convData.stickerId) throw new Error('Sticker ID mismatch between cache and original');
    if (cacheElapsed > 200) throw new Error(`Cache hit took too long: ${cacheElapsed}ms`);

    // 5. Test Download sticker
    const dlRes = await httpGet(`http://localhost:3099/api/stickers/${convData.stickerId}/download`);
    console.log(`GET /api/stickers/${convData.stickerId}/download -> Status: ${dlRes.status}, Content-Type: ${dlRes.headers['content-type']}`);
    if (dlRes.status !== 200 || dlRes.headers['content-type'] !== 'image/webp') {
      throw new Error('Failed to download generated sticker');
    }

    // 6. Test Download pack
    const packRes = await httpGet(`http://localhost:3099/api/stickers/${convData.stickerId}/pack`);
    console.log(`GET /api/stickers/${convData.stickerId}/pack -> Status: ${packRes.status}, Content-Length: ${packRes.headers['content-length']}`);
    if (packRes.status !== 200) throw new Error('Failed to download sticker pack');

    // 6.1 Test Pro Gating on Sound Stickers (non-Pro request MUST be rejected with 403 PRO_REQUIRED)
    console.log('Testing Pro gating for includeSound=true as non-Pro user...');
    const freeSoundRes = await httpPostJson('http://localhost:3099/api/convert', {
      videoUrl: '/samples/sample-bars.mp4',
      startTime: 0,
      duration: 1.5,
      fps: 12,
      includeSound: true
    });
    const freeSoundData = JSON.parse(freeSoundRes.body);
    console.log('Free user sound request -> Status:', freeSoundRes.status, 'Code:', freeSoundData.code);
    if (freeSoundRes.status !== 403 || freeSoundData.code !== 'PRO_REQUIRED') {
      throw new Error(`Expected 403 PRO_REQUIRED for free user sound sticker, got ${freeSoundRes.status} (${freeSoundData.code})`);
    }

    // 6.2 Test /api/stickers/:id/sound returns 404 for silent sticker
    const silentSoundRes = await httpGet(`http://localhost:3099/api/stickers/${convData.stickerId}/sound`);
    console.log(`GET /api/stickers/${convData.stickerId}/sound (silent) -> Status: ${silentSoundRes.status}`);
    if (silentSoundRes.status !== 404) {
      throw new Error(`Expected 404 for silent sticker sound, got ${silentSoundRes.status}`);
    }

    // 7. Test Universal GIF Link Extraction & Conversion (non-Twitter links)
    console.log('Testing /api/extract with GIPHY share page link...');
    const giphyExtractRes = await httpPostJson('http://localhost:3099/api/extract', {
      url: 'https://giphy.com/gifs/funny-cat-ICOgUNjpvO0PC'
    });
    const giphyData = JSON.parse(giphyExtractRes.body);
    console.log('GIPHY extract result:', giphyData);
    if (!giphyData.success || giphyData.mediaType !== 'gif' || !giphyData.videoUrl.includes('ICOgUNjpvO0PC')) {
      throw new Error('Failed to resolve GIPHY share URL to direct GIF');
    }

    console.log('Testing /api/extract with Imgur .gifv link...');
    const imgurExtractRes = await httpPostJson('http://localhost:3099/api/extract', {
      url: 'https://i.imgur.com/test1234.gifv'
    });
    const imgurData = JSON.parse(imgurExtractRes.body);
    console.log('Imgur extract result:', imgurData);
    if (!imgurData.success || !imgurData.videoUrl.endsWith('.mp4')) {
      throw new Error('Failed to resolve Imgur .gifv URL');
    }

    console.log('Testing /api/extract and /api/convert with direct remote HTTP GIF URL...');
    const directGifUrl = 'http://localhost:3099/samples/sample-earth.gif';
    const gifExtractRes = await httpPostJson('http://localhost:3099/api/extract', {
      url: directGifUrl
    });
    const gifExtractData = JSON.parse(gifExtractRes.body);
    console.log('Direct GIF extract result:', gifExtractData);
    if (!gifExtractData.success || gifExtractData.mediaType !== 'gif') {
      throw new Error('Failed to extract direct GIF URL');
    }

    const gifConvRes = await httpPostJson('http://localhost:3099/api/convert', {
      videoUrl: gifExtractData.videoUrl,
      startTime: 0,
      duration: 3.0,
      fps: 12,
      quality: 65,
      packName: 'Universal GIF Test',
      author: 'gifsticker.site'
    });
    const gifConvData = JSON.parse(gifConvRes.body);
    console.log('GIF conversion result:', {
      success: gifConvData.success,
      stickerId: gifConvData.stickerId,
      sizeKb: gifConvData.sizeKb,
      isCompliant: gifConvData.isCompliant
    });
    if (!gifConvData.success || !gifConvData.isCompliant) {
      throw new Error('Failed to convert remote GIF link to WhatsApp sticker');
    }

    console.log('\n🎉 ALL INTEGRATION TESTS PASSED PERFECTLY! 🎉\n');
  } finally {
    serverProcess.kill();
  }
}

runIntegrationTest().catch(err => {
  console.error('Integration test failed:', err);
  process.exit(1);
});

