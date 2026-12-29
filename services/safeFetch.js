// Fetching of user-supplied URLs. Every outside request made on a visitor's behalf goes through here, so that
// links can never reach this server's own network and proxied files can never run as pages on our domain.
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');

const BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const privateRanges = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
].forEach(([range, bits]) => privateRanges.addSubnet(range, bits, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
].forEach(([range, bits]) => privateRanges.addSubnet(range, bits, 'ipv6'));

class BlockedUrlError extends Error {
  constructor(message = 'This link points to an address that is not allowed.') {
    super(message);
    this.name = 'BlockedUrlError';
    this.code = 'BLOCKED_URL';
  }
}

// Only for automated tests that serve media from localhost. Never honoured in production.
function privateHostsAllowed() {
  return process.env.NODE_ENV !== 'production' && process.env.ALLOW_PRIVATE_MEDIA_HOSTS === '1';
}

function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (!family) return true;
  return privateRanges.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/** Parses a URL and rejects anything that is not plain http(s) to a public address. */
function parseSafeUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (e) {
    throw new BlockedUrlError('Please enter a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new BlockedUrlError();
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host) && !privateHostsAllowed()) throw new BlockedUrlError();
  return parsed;
}

/** DNS lookup for http(s).request that refuses names pointing at private addresses (checked at connect time). */
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!privateHostsAllowed() && addresses.some(a => isPrivateAddress(a.address))) {
      return callback(new BlockedUrlError());
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

/** Checks a URL before handing it to an outside program (yt-dlp, FFmpeg) that does its own networking. */
async function assertPublicUrl(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return parsed;
  await new Promise((resolve, reject) => {
    safeLookup(host, {}, err => {
      if (!err) return resolve();
      reject(err.code === 'BLOCKED_URL' ? err : new Error('Could not find that website. Please check the link.'));
    });
  });
  return parsed;
}

/**
 * GETs a URL, following redirects and re-checking every hop.
 * `headers` may be a function of the current URL. Resolves with the response stream and the final URL.
 */
function safeGet(rawUrl, { headers = {}, timeoutMs = 25000, maxRedirects = 5, onRequest } = {}) {
  return new Promise((resolve, reject) => {
    function step(urlStr, hopsLeft) {
      let parsed;
      try {
        parsed = parseSafeUrl(urlStr);
      } catch (e) {
        return reject(e);
      }
      const client = parsed.protocol === 'https:' ? https : http;
      const hopHeaders = typeof headers === 'function' ? headers(parsed) : headers;
      const req = client.get(parsed, { headers: hopHeaders, lookup: safeLookup }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (hopsLeft <= 0) return reject(new Error('Too many redirects'));
          let next;
          try {
            next = new URL(res.headers.location, parsed).toString();
          } catch (e) {
            return reject(new Error('Invalid redirect'));
          }
          return step(next, hopsLeft - 1);
        }
        resolve({ res, url: parsed.toString() });
      });
      if (onRequest) onRequest(req);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('Download timed out')));
      req.on('error', reject);
    }
    step(rawUrl, maxRedirects);
  });
}

function isTwitterCdn(hostname) {
  return /(^|\.)(twimg\.com|twitter\.com|x\.com)$/i.test(hostname || '');
}

/** Browser-like headers. Some CDNs want no Referer, others want their own site as the Referer. */
function mediaHeaders(parsed, attemptMode = 'default') {
  const headers = {
    'User-Agent': BROWSER_USER_AGENT,
    'Accept': 'image/avif,image/webp,image/apng,image/gif,video/*,*/*;q=0.8'
  };
  if (isTwitterCdn(parsed.hostname)) {
    if (attemptMode === 'default') headers.Referer = 'https://twitter.com/';
  } else if (attemptMode === 'alternate') {
    headers.Referer = `${parsed.origin}/`;
  }
  return headers;
}

const TYPE_BY_EXTENSION = {
  gif: 'image/gif', webp: 'image/webp', png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  avif: 'image/avif', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', m4v: 'video/mp4'
};

/**
 * Returns a content type that is safe to serve from our own domain, or null when the file is not media.
 * Web pages, scripts and SVG (which can carry scripts) are refused.
 */
function safeMediaType(contentType, url = '', extHint = '') {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/svg+xml') return null;
  if (/^(image|video|audio)\/[a-z0-9.+-]+$/.test(type)) return type;
  if (type && !['application/octet-stream', 'binary/octet-stream', 'application/mp4'].includes(type)) return null;
  let ext = String(extHint).toLowerCase();
  if (!TYPE_BY_EXTENSION[ext]) {
    try {
      ext = (new URL(url).pathname.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
    } catch (e) {
      ext = '';
    }
  }
  return TYPE_BY_EXTENSION[ext] || 'video/mp4';
}

module.exports = {
  BlockedUrlError,
  isPrivateAddress,
  parseSafeUrl,
  assertPublicUrl,
  safeGet,
  mediaHeaders,
  safeMediaType
};
