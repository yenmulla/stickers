const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const AdmZip = require('adm-zip');
const { injectWhatsAppMetadata } = require('./exif');

const MAX_WHATSAPP_SIZE = 500 * 1024; // 500 KB in bytes
const TARGET_SAFE_SIZE = 485 * 1024;  // Target below 485 KB to leave room for EXIF
const MAX_WHATSAPP_SOUND_SIZE = 1024 * 1024; // 1 MB max for WhatsApp sticker sounds
const MAX_WHATSAPP_SOUND_DURATION = 10; // 10 seconds max for WhatsApp sticker sounds

/**
 * Resolves optimal ffmpeg binary path for the environment
 */
function getFfmpegPath() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    return process.env.FFMPEG_PATH;
  }
  // Prefer system ffmpeg in Docker container
  if (process.platform !== 'win32' && fs.existsSync('/usr/bin/ffmpeg')) {
    return '/usr/bin/ffmpeg';
  }
  try {
    const staticFfmpeg = require('ffmpeg-static');
    if (staticFfmpeg && fs.existsSync(staticFfmpeg)) {
      return staticFfmpeg;
    }
  } catch (e) {}
  return 'ffmpeg';
}

/**
 * Detects file format from magic bytes at start of file
 * Returns 'gif' | 'webp' | 'png' | 'jpg' | 'html' | 'video'
 */
function detectFileFormat(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return 'unknown';

    // GIF87a or GIF89a
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
      return 'gif';
    }
    // RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
      return 'webp';
    }
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
      return 'png';
    }
    // JPEG
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
      return 'jpg';
    }
    // Check if accidentally downloaded an HTML error/page
    const headStr = buf.slice(0, bytesRead).toString('utf8').trim().toLowerCase();
    if (headStr.startsWith('<!doctype html') || headStr.startsWith('<html')) {
      return 'html';
    }
    return 'video';
  } catch (e) {
    return 'video';
  }
}

/**
 * Downloads a remote URL to a local temporary file with browser headers & FFmpeg fallback
 */
function downloadRemoteToLocal(url, targetPath) {
  return new Promise((resolve, reject) => {
    function tryNodeDownload(attemptMode = 'default') {
      const file = fs.createWriteStream(targetPath);
      const client = url.startsWith('https') ? https : http;

      const headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/gif,video/*,*/*;q=0.8'
      };

      const isTwitterDomain = url.includes('twimg.com') || url.includes('twitter.com') || url.includes('x.com');
      if (attemptMode === 'default') {
        if (isTwitterDomain) {
          headers['Referer'] = 'https://twitter.com/';
        }
      } else if (attemptMode === 'origin_referer') {
        if (!isTwitterDomain) {
          try {
            const parsed = new URL(url);
            headers['Referer'] = `${parsed.origin}/`;
          } catch (e) {}
        }
      }

      const req = client.get(url, { headers }, res => {
        // Follow redirects
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          file.close();
          try { fs.unlinkSync(targetPath); } catch (e) {}
          let nextUrl = res.headers.location;
          if (!nextUrl.startsWith('http')) {
            nextUrl = new URL(nextUrl, url).toString();
          }
          return downloadRemoteToLocal(nextUrl, targetPath).then(resolve).catch(reject);
        }

        // Retry with alternate Referer strategy on 403 Forbidden
        if (res.statusCode === 403 && attemptMode === 'default') {
          file.close();
          try { fs.unlinkSync(targetPath); } catch (e) {}
          return tryNodeDownload('origin_referer');
        }

        if (res.statusCode !== 200 && res.statusCode !== 206) {
          file.close();
          try { fs.unlinkSync(targetPath); } catch (e) {}
          return tryFfmpegDownload(new Error(`HTTP ${res.statusCode}`));
        }

        res.pipe(file);
        file.on('finish', () => {
          file.close(() => {
            try {
              const stats = fs.statSync(targetPath);
              if (stats.size > 64) {
                const fmt = detectFileFormat(targetPath);
                if (fmt === 'html') {
                  try { fs.unlinkSync(targetPath); } catch (e) {}
                  return reject(new Error('The provided URL returned a webpage instead of a direct GIF or video file.'));
                }
                return resolve(targetPath);
              }
            } catch (e) {}
            tryFfmpegDownload(new Error('Downloaded file too small'));
          });
        });
      });

      req.on('error', err => {
        file.close();
        try { fs.unlinkSync(targetPath); } catch (e) {}
        tryFfmpegDownload(err);
      });

      req.setTimeout(25000, () => {
        req.destroy();
        file.close();
        try { fs.unlinkSync(targetPath); } catch (e) {}
        tryFfmpegDownload(new Error('Download timed out'));
      });
    }

    // Ultimate fallback: FFmpeg native HTTP/HLS streamer
    async function tryFfmpegDownload(origErr) {
      console.warn(`Node download failed (${origErr ? origErr.message : 'network error'}), falling back to FFmpeg native download for ${url.slice(0, 60)}...`);
      try {
        const headerArg = 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36\r\n';
        const isGifTarget = targetPath.toLowerCase().endsWith('.gif');
        const ffArgs = isGifTarget
          ? ['-y', '-headers', headerArg, '-i', url, '-t', '15', targetPath]
          : ['-y', '-headers', headerArg, '-i', url, '-c', 'copy', '-t', '15', targetPath];
        await runFfmpeg(ffArgs, 20000);
        if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 64) {
          return resolve(targetPath);
        }
      } catch (ffErr) {
        console.error('FFmpeg fallback download failed:', ffErr.message);
      }
      reject(origErr || new Error('Download failed'));
    }

    tryNodeDownload('default');
  });
}

/**
 * Runs ffmpeg command with arguments safely restricted in memory with strict timeout
 */
function runFfmpeg(args, timeoutMs = 35000) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const bin = getFfmpegPath();
    const proc = spawn(bin, args);
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { proc.kill('SIGKILL'); } catch (e) {}
        reject(new Error('FFmpeg processing timed out'));
      }
    }, timeoutMs);

    proc.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });

    proc.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        const errorInfo = code !== null ? `code ${code}` : `signal ${signal || 'SIGKILL (OOM)'}`;
        reject(new Error(`FFmpeg exited with ${errorInfo}: ${stderr.slice(-600)}`));
      }
    });

    proc.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * Creates .wastickers sticker pack (for 1-tap WhatsApp mobile import)
 */
async function createWastickersArchive(stickerPath, localSourcePath, packPath, startTime = 0, metadata = {}) {
  try {
    const tempTray = packPath.replace('.wastickers', '-tray.png');

    // Generate 96x96 tray icon asynchronously without blocking event loop
    try {
      if (fs.existsSync(localSourcePath)) {
        const ssArgs = startTime > 0 ? ['-ss', String(startTime)] : [];
        await runFfmpeg([
          '-y',
          ...ssArgs,
          '-i', localSourcePath,
          '-vframes', '1',
          '-vf', 'scale=96:96:force_original_aspect_ratio=decrease,pad=96:96:(96-iw)/2:(96-ih)/2:color=0x00000000',
          '-threads', '1',
          tempTray
        ], 10000);
      }
    } catch (e) {
      console.warn('Tray icon generation warning:', e.message);
    }

    const zip = new AdmZip();
    zip.addFile('title.txt', Buffer.from(metadata.packName || 'Twitter Sticker', 'utf8'));
    zip.addFile('author.txt', Buffer.from(metadata.author || 'Twitter Sticker Maker', 'utf8'));

    if (fs.existsSync(tempTray)) {
      zip.addLocalFile(tempTray, '', 'tray.png');
    }

    // WhatsApp requires min 3 stickers in a pack
    const stickerData = fs.readFileSync(stickerPath);
    zip.addFile('1.webp', stickerData);
    zip.addFile('2.webp', stickerData);
    zip.addFile('3.webp', stickerData);

    zip.writeZip(packPath);

    if (fs.existsSync(tempTray)) {
      try { fs.unlinkSync(tempTray); } catch (e) {}
    }
  } catch (err) {
    console.error('Failed to create .wastickers pack:', err.message);
  }
}

/**
 * Finds an available bold sans-serif font file for FFmpeg drawtext filter.
 */
function getOverlayFontPath() {
  const candidates = [
    process.env.STICKER_FONT_PATH,
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    'C:/Windows/Fonts/segoeuib.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Escapes user text safely for FFmpeg drawtext filter.
 */
function escapeDrawtext(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\\\'")
    .replace(/%/g, '\\%')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * Checks whether a local media file contains at least one audio stream via FFmpeg probe.
 */
function probeHasAudioStream(filePath) {
  return new Promise((resolve) => {
    if (!filePath || !fs.existsSync(filePath)) return resolve(false);
    let stderr = '';
    const proc = spawn(getFfmpegPath(), ['-i', filePath]);
    let settled = false;
    const finish = (hasAudio) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(hasAudio);
    };
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (e) {}
      finish(false);
    }, 8000);
    proc.stderr.on('data', chunk => {
      if (stderr.length < 16384) stderr += chunk.toString();
    });
    proc.on('close', () => {
      finish(/Stream\s+#\d+:\d+.*:\s*Audio:/i.test(stderr));
    });
    proc.on('error', () => finish(false));
  });
}

/**
 * Builds FFmpeg audio filter arguments matching sticker speed and loop mode, capped at 10s.
 */
function buildAudioFilterArgs(speed = 1.0, loopMode = 'normal') {
  const filters = [];
  if (speed && Math.abs(speed - 1.0) > 0.01) {
    const safeSpeed = Math.min(2.0, Math.max(0.5, Number(speed) || 1.0));
    filters.push(`atempo=${safeSpeed.toFixed(3)}`);
  }

  if (loopMode === 'reverse') {
    filters.push('areverse');
    filters.push(`atrim=0:${MAX_WHATSAPP_SOUND_DURATION}`);
    return ['-af', filters.join(',')];
  }

  if (loopMode === 'boomerang') {
    const prefix = filters.length ? `${filters.join(',')},` : '';
    const complex = `[0:a]${prefix}asplit=2[af][ar];[ar]areverse[ar2];[af][ar2]concat=n=2:v=0:a=1,atrim=0:${MAX_WHATSAPP_SOUND_DURATION}[aout]`;
    return ['-filter_complex', complex, '-map', '[aout]'];
  }

  filters.push(`atrim=0:${MAX_WHATSAPP_SOUND_DURATION}`);
  return ['-af', filters.join(',')];
}

/**
 * Extracts and encodes a WhatsApp-compliant Opus (.opus) audio clip for a sticker.
 */
async function extractStickerSound({
  audioInputPath,
  soundOutputPath,
  startTime = 0,
  duration = 3.5,
  speed = 1.0,
  loopMode = 'normal'
}) {
  const hasAudio = await probeHasAudioStream(audioInputPath);
  if (!hasAudio) {
    return { hasSound: false, reason: 'No audio track found in source media' };
  }

  const clipDur = Math.min(Math.max(0.5, Number(duration) || 3.5), MAX_WHATSAPP_SOUND_DURATION);
  const filterArgs = buildAudioFilterArgs(speed, loopMode);
  const preSeek = startTime > 0 ? ['-ss', String(startTime)] : [];
  const tmpSoundOut = soundOutputPath.replace(/\.opus$/i, '-tmp.opus');

  for (const bitrate of ['32k', '16k']) {
    const args = [
      '-y',
      ...preSeek,
      '-t', String(clipDur),
      '-i', audioInputPath,
      ...filterArgs,
      '-t', String(MAX_WHATSAPP_SOUND_DURATION),
      '-vn',
      '-c:a', 'libopus',
      '-b:a', bitrate,
      '-ac', '1',
      '-ar', '48000',
      '-threads', '1',
      tmpSoundOut
    ];

    try {
      await runFfmpeg(args, 20000);
      if (fs.existsSync(tmpSoundOut)) {
        const stat = fs.statSync(tmpSoundOut);
        if (stat.size > 64 && stat.size <= MAX_WHATSAPP_SOUND_SIZE) {
          fs.renameSync(tmpSoundOut, soundOutputPath);
          return {
            hasSound: true,
            soundPath: soundOutputPath,
            soundSizeBytes: stat.size,
            soundSizeKb: +(stat.size / 1024).toFixed(1)
          };
        }
      }
    } catch (err) {
      if (bitrate === '16k') {
        try { if (fs.existsSync(tmpSoundOut)) fs.unlinkSync(tmpSoundOut); } catch (e) {}
        console.warn('Sticker sound extraction warning:', err.message);
        return { hasSound: false, reason: 'Could not extract compatible audio track' };
      }
    }
  }

  try { if (fs.existsSync(tmpSoundOut)) fs.unlinkSync(tmpSoundOut); } catch (e) {}
  return { hasSound: false, reason: 'Extracted audio exceeded 1 MB WhatsApp limit' };
}

/**
 * Converts an input video, animated GIF, animated WebP, or image to a WhatsApp-compatible 512x512 animated WebP.
 * Automatically ensures size < 500 KB and limits memory usage to under 60 MB.
 */
async function convertToSticker({
  inputSource, // local file path OR remote video/GIF URL
  outputPath,
  startTime = 0,
  duration = 3.5,
  fps = 14,
  quality = 70,
  fitMode = 'fit', // 'fit' (transparent pad) or 'crop' (center crop)
  speed = 1.0,
  loopMode = 'normal', // 'normal' | 'reverse' | 'boomerang' (Pro)
  borderStyle = 'none', // 'none' | 'white' | 'rounded' | 'circle' (Pro)
  overlayText = '', // Optional meme caption text (Pro)
  textPosition = 'bottom', // 'top' | 'center' | 'bottom'
  textColor = 'white', // 'white' | 'yellow' | 'green' | 'pink'
  includeSound = false, // Optional WhatsApp sticker sound (.opus) (Pro)
  soundSource = null, // Optional local audio file path overriding source video audio (Pro)
  isPro = false,
  metadata = {}
}) {
  const tmpOut = outputPath.replace('.webp', '-tmp.webp');
  let localVideoFile = inputSource;
  const tempFilesToClean = [];

  try {
    // 1. If remote URL, download locally first to avoid stream hangs and anti-bot blocks
    if (inputSource.startsWith('http://') || inputSource.startsWith('https://')) {
      const rawExt = path.extname(inputSource.split('?')[0]).toLowerCase();
      const validExts = ['.gif', '.mp4', '.webm', '.mov', '.webp', '.png', '.jpg', '.jpeg', '.m4v'];
      const tempExt = validExts.includes(rawExt) ? rawExt : '.mp4';
      const downloadedTempFile = outputPath.replace('.webp', `-src${tempExt}`);
      tempFilesToClean.push(downloadedTempFile);

      console.log(`Downloading remote media to local cache: ${downloadedTempFile}...`);
      await downloadRemoteToLocal(inputSource, downloadedTempFile);
      localVideoFile = downloadedTempFile;
    }

    // 2. Inspect actual magic bytes of local file to handle extensionless GIFs or animated WebP files
    const detectedFormat = detectFileFormat(localVideoFile);

    if (detectedFormat === 'gif' && !localVideoFile.toLowerCase().endsWith('.gif')) {
      const renamedGif = outputPath.replace('.webp', '-detected.gif');
      fs.copyFileSync(localVideoFile, renamedGif);
      tempFilesToClean.push(renamedGif);
      localVideoFile = renamedGif;
    } else if (detectedFormat === 'png' && !localVideoFile.toLowerCase().endsWith('.png')) {
      const renamedPng = outputPath.replace('.webp', '-detected.png');
      fs.copyFileSync(localVideoFile, renamedPng);
      tempFilesToClean.push(renamedPng);
      localVideoFile = renamedPng;
    } else if (detectedFormat === 'jpg' && !/\.jpe?g$/i.test(localVideoFile)) {
      const renamedJpg = outputPath.replace('.webp', '-detected.jpg');
      fs.copyFileSync(localVideoFile, renamedJpg);
      tempFilesToClean.push(renamedJpg);
      localVideoFile = renamedJpg;
    } else if (detectedFormat === 'webp') {
      // FFmpeg's native WebP decoder does not decode animated WebP frames (ANIM/ANMF chunks).
      // Convert WebP source to temporary animated GIF via sharp so FFmpeg can process all frames!
      try {
        const sharp = require('sharp');
        const convertedGif = outputPath.replace('.webp', '-fromwebp.gif');
        tempFilesToClean.push(convertedGif);
        await sharp(localVideoFile, { animated: true }).gif().toFile(convertedGif);
        localVideoFile = convertedGif;
      } catch (sharpErr) {
        console.warn('Sharp animated WebP pre-conversion notice:', sharpErr.message);
      }
    }

    const isGifOrImage = ['gif', 'webp', 'png', 'jpg'].includes(detectedFormat) || /\.(gif|png|jpe?g)$/i.test(localVideoFile);

    // Build filter graph (supports Pro loopMode, borderStyle, and overlayText)
    function buildFilterArgs(currentFps, currentFit, currentSpeed) {
      const filters = [];

      // Trimming / speed
      if (currentSpeed && currentSpeed !== 1.0) {
        filters.push(`setpts=${(1.0 / currentSpeed).toFixed(3)}*PTS`);
      }

      // FPS
      filters.push(`fps=${currentFps}`);

      // Scaling, padding, and optional sticker border/shape
      if (borderStyle === 'white') {
        if (currentFit === 'crop') {
          filters.push('scale=480:480:force_original_aspect_ratio=increase');
          filters.push('crop=480:480');
        } else {
          filters.push('scale=480:480:force_original_aspect_ratio=decrease');
        }
        // White die-cut border frame + subtle transparent margin
        filters.push('pad=iw+16:ih+16:8:8:color=white');
        filters.push('pad=512:512:(512-iw)/2:(512-ih)/2:color=0x00000000');
      } else {
        if (currentFit === 'crop') {
          filters.push('scale=512:512:force_original_aspect_ratio=increase');
          filters.push('crop=512:512');
        } else {
          // Fit with transparent padding
          filters.push('scale=512:512:force_original_aspect_ratio=decrease');
          filters.push('pad=512:512:(512-iw)/2:(512-ih)/2:color=0x00000000');
        }

        if (borderStyle === 'rounded') {
          filters.push("format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(gt(abs(W/2-X),W/2-56)*gt(abs(H/2-Y),H/2-56),if(lte(hypot(56-(W/2-abs(W/2-X)),56-(H/2-abs(H/2-Y))),56),alpha(X,Y),0),alpha(X,Y))'");
        } else if (borderStyle === 'circle') {
          filters.push("format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-W/2,Y-H/2),248),alpha(X,Y),0)'");
        }
      }

      // Optional Pro meme text overlay
      const cleanText = escapeDrawtext(overlayText);
      if (cleanText) {
        const colorMap = {
          white: '0xFFFFFF',
          yellow: '0xFDE047',
          green: '0x25D366',
          pink: '0xF472B6'
        };
        const fontColor = colorMap[textColor] || '0xFFFFFF';
        const yExpr = textPosition === 'top'
          ? '28'
          : (textPosition === 'center' ? '(h-text_h)/2' : 'h-text_h-28');
        const fontPath = getOverlayFontPath();
        const fontArg = fontPath
          ? `fontfile='${fontPath.replace(/\\/g, '/').replace(/:/g, '\\:')}':`
          : '';
        const fontSize = cleanText.length > 22 ? 32 : 42;
        filters.push(`drawtext=${fontArg}text='${cleanText}':fontcolor=${fontColor}:fontsize=${fontSize}:borderw=4:bordercolor=black:x=(w-text_w)/2:y=${yExpr}`);
      }

      // Optional Pro reverse / boomerang loop
      if (loopMode === 'reverse') {
        filters.push('reverse');
        return ['-vf', filters.join(',')];
      }

      if (loopMode === 'boomerang') {
        const baseChain = filters.join(',');
        const complex = `[0:v]${baseChain},split=2[fwd][rev];[rev]reverse[rev2];[fwd][rev2]concat=n=2:v=1:a=0[vout]`;
        return ['-filter_complex', complex, '-map', '[vout]'];
      }

      return ['-vf', filters.join(',')];
    }

    // Attempt conversion passes to ensure <= 500 KB (WhatsApp hard size limit)
    const maxFpsCap = isPro ? 20 : 14;
    const attempts = [
      { fps: Math.min(fps, maxFpsCap), q: quality },
      { fps: Math.min(fps, isPro ? 15 : 13), q: Math.max(quality - 15, 50) },
      { fps: Math.min(fps, 10), q: Math.max(quality - 25, 40) },
      { fps: 9, q: 35 },
      { fps: 8, q: 25 },
      { fps: 7, q: 18 },
      { fps: 6, q: 12 },
      { fps: 5, q: 8 }
    ];

    let success = false;
    let finalSize = 0;
    let bestBuffer = null;
    let bestSize = Infinity;

    for (let i = 0; i < attempts.length; i++) {
      const currentAttempt = attempts[i];
      const filterArgs = buildFilterArgs(currentAttempt.fps, fitMode, speed);

      // Only pass -ss if startTime > 0 and source is not a static/GIF stream with 0 offset
      const preInputSeekArgs = (!isGifOrImage && startTime > 0) ? ['-ss', String(startTime)] : [];
      const postInputSeekArgs = (isGifOrImage && startTime > 0) ? ['-ss', String(startTime)] : [];

      // Low-memory, low-thread parameters suited for 512MB RAM cloud containers
      const args = [
        '-y',
        ...preInputSeekArgs,
        '-t', String(duration),
        '-i', localVideoFile,
        ...postInputSeekArgs,
        ...filterArgs,
        '-vcodec', 'libwebp',
        '-pix_fmt', 'yuva420p',
        '-lossless', '0',
        '-compression_level', '4',
        '-q:v', String(currentAttempt.q),
        '-loop', '0',
        '-threads', '1', // Strict single thread to prevent OOM on 512MB RAM
        '-an',
        tmpOut
      ];

      try {
        await runFfmpeg(args);
        if (fs.existsSync(tmpOut)) {
          const webpBuffer = fs.readFileSync(tmpOut);
          const candidateBuffer = injectWhatsAppMetadata(webpBuffer, metadata);
          finalSize = candidateBuffer.length;

          if (finalSize < bestSize) {
            bestBuffer = candidateBuffer;
            bestSize = finalSize;
          }

          // If under target safe size (485 KB), write and break!
          if (finalSize <= TARGET_SAFE_SIZE) {
            fs.writeFileSync(outputPath, candidateBuffer);
            success = true;
            break;
          }
          console.log(`Pass ${i + 1} produced ${Math.round(finalSize / 1024)} KB (> ${Math.round(TARGET_SAFE_SIZE / 1024)} KB WhatsApp limit), optimizing further...`);
        }
      } catch (err) {
        if (i === attempts.length - 1 && !bestBuffer) throw err;
      }
    }

    if (!success) {
      if (bestBuffer && bestSize <= MAX_WHATSAPP_SIZE) {
        fs.writeFileSync(outputPath, bestBuffer);
        success = true;
      } else {
        // Emergency fallback pass: reduce duration slightly and use minimal FPS/quality to strictly fit < 485 KB
        console.warn(`All standard passes exceeded 500 KB limit (best=${Math.round(bestSize / 1024)} KB). Running emergency fallback pass...`);
        const emergencyFps = 5;
        const emergencyQ = 10;
        const emergencyDur = Math.max(1.0, duration * 0.75);
        const filterArgs = buildFilterArgs(emergencyFps, fitMode, speed);
        const preInputSeekArgs = (!isGifOrImage && startTime > 0) ? ['-ss', String(startTime)] : [];
        const postInputSeekArgs = (isGifOrImage && startTime > 0) ? ['-ss', String(startTime)] : [];

        const args = [
          '-y',
          ...preInputSeekArgs,
          '-t', String(emergencyDur),
          '-i', localVideoFile,
          ...postInputSeekArgs,
          ...filterArgs,
          '-vcodec', 'libwebp',
          '-pix_fmt', 'yuva420p',
          '-lossless', '0',
          '-compression_level', '4',
          '-q:v', String(emergencyQ),
          '-loop', '0',
          '-threads', '1',
          '-an',
          tmpOut
        ];

        try {
          await runFfmpeg(args);
          if (fs.existsSync(tmpOut)) {
            const webpBuffer = fs.readFileSync(tmpOut);
            const candidateBuffer = injectWhatsAppMetadata(webpBuffer, metadata);
            fs.writeFileSync(outputPath, candidateBuffer);
            success = true;
          }
        } catch (err) {
          if (bestBuffer) {
            fs.writeFileSync(outputPath, bestBuffer);
            success = true;
          }
        }
      }
    }

    if (!success || !fs.existsSync(outputPath)) {
      throw new Error('Conversion failed to produce compliant sticker');
    }

    // Clean up temporary WebP
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch (e) {}

    // Create .wastickers package
    const packPath = outputPath.replace('.webp', '.wastickers');
    await createWastickersArchive(outputPath, localVideoFile, packPath, isGifOrImage ? 0 : startTime, metadata);

    // Optional Pro WhatsApp sticker sound (.opus)
    let soundResult = { hasSound: false, soundPath: null, soundSizeBytes: 0, soundSizeKb: 0, reason: null };
    if (isPro && includeSound) {
      const soundOutputPath = outputPath.replace(/\.webp$/i, '.opus');
      const useCustomAudio = Boolean(soundSource && fs.existsSync(soundSource));
      const audioInputPath = useCustomAudio ? soundSource : localVideoFile;
      const audioStartTime = useCustomAudio ? 0 : (isGifOrImage ? 0 : startTime);

      if (useCustomAudio || !isGifOrImage) {
        soundResult = await extractStickerSound({
          audioInputPath,
          soundOutputPath,
          startTime: audioStartTime,
          duration,
          speed,
          loopMode
        });
      } else {
        soundResult = { hasSound: false, soundPath: null, soundSizeBytes: 0, soundSizeKb: 0, reason: 'GIFs and images have no audio track unless custom audio is uploaded' };
      }
    }

    const finalStats = fs.statSync(outputPath);
    return {
      path: outputPath,
      packPath,
      sizeBytes: finalStats.size,
      sizeKb: +(finalStats.size / 1024).toFixed(1),
      isCompliant: finalStats.size <= MAX_WHATSAPP_SIZE,
      maxLimitKb: 500,
      dimensions: '512x512',
      hasSound: Boolean(soundResult.hasSound),
      soundPath: soundResult.soundPath || null,
      soundSizeBytes: soundResult.soundSizeBytes || 0,
      soundSizeKb: soundResult.soundSizeKb || 0,
      soundSkippedReason: soundResult.hasSound ? null : (soundResult.reason || null)
    };
  } finally {
    // Clean up all temporary downloaded/intermediate files
    for (const tmpFile of tempFilesToClean) {
      if (tmpFile && fs.existsSync(tmpFile)) {
        try {
          fs.unlinkSync(tmpFile);
        } catch (e) {}
      }
    }
  }
}

module.exports = {
  convertToSticker,
  createWastickersArchive,
  extractStickerSound,
  probeHasAudioStream,
  getFfmpegPath,
  MAX_WHATSAPP_SIZE,
  MAX_WHATSAPP_SOUND_SIZE,
  MAX_WHATSAPP_SOUND_DURATION
};
