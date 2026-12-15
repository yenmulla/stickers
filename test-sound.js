const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  convertToSticker,
  getFfmpegPath,
  MAX_WHATSAPP_SOUND_SIZE
} = require('./services/converter');

async function runSoundTests() {
  console.log('--- Testing Pro Sticker Sound Extraction (.opus) ---');
  const tmpDir = path.join(__dirname, 'uploads', 'test-sound-suite');
  fs.mkdirSync(tmpDir, { recursive: true });

  const ffmpeg = getFfmpegPath();
  const sampleWithAudio = path.join(tmpDir, 'av-sample.mp4');
  const customAudio = path.join(tmpDir, 'custom-beep.mp3');

  try {
    // Generate 2.5s synthetic video WITH audio track
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x320:d=2.5',
      '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2.5',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k',
      sampleWithAudio
    ], { stdio: 'pipe' });

    // Generate custom audio clip
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=660:duration=2.0',
      '-c:a', 'libmp3lame', '-b:a', '64k',
      customAudio
    ], { stdio: 'pipe' });

    // 1. Non-Pro user with includeSound: true must NOT produce sound
    const freeOut = path.join(tmpDir, 'free-sticker.webp');
    const freeRes = await convertToSticker({
      inputSource: sampleWithAudio,
      outputPath: freeOut,
      startTime: 0,
      duration: 1.5,
      fps: 10,
      includeSound: true,
      isPro: false
    });
    assert.strictEqual(freeRes.hasSound, false, 'Non-Pro user must not receive sticker sound');
    assert.strictEqual(fs.existsSync(freeOut.replace('.webp', '.opus')), false, 'No .opus file should exist for non-Pro');
    console.log('✅ Non-Pro sound suppression verified');

    // 2. Pro user with includeSound: true on video WITH audio produces compliant .opus
    const proOut = path.join(tmpDir, 'pro-sticker.webp');
    const proRes = await convertToSticker({
      inputSource: sampleWithAudio,
      outputPath: proOut,
      startTime: 0,
      duration: 1.5,
      fps: 12,
      speed: 1.25,
      loopMode: 'boomerang',
      includeSound: true,
      isPro: true
    });
    assert.strictEqual(proRes.hasSound, true, 'Pro user should receive sticker sound');
    assert.ok(proRes.soundPath && fs.existsSync(proRes.soundPath), '.opus sound file must exist');
    assert.ok(proRes.soundSizeBytes > 64 && proRes.soundSizeBytes <= MAX_WHATSAPP_SOUND_SIZE, 'Sound size must be within WhatsApp 1MB limit');

    const opusHeader = fs.readFileSync(proRes.soundPath).slice(0, 4).toString('ascii');
    assert.strictEqual(opusHeader, 'OggS', 'WhatsApp .opus sound file must be in an Ogg container');
    console.log(`✅ Pro sticker sound generated (${proRes.soundSizeKb} KB .opus, OggS header)`);

    // 3. Pro user with silent GIF + custom soundSource produces .opus
    const gifOut = path.join(tmpDir, 'pro-gif-sound.webp');
    const gifRes = await convertToSticker({
      inputSource: path.join(__dirname, 'public', 'samples', 'sample-earth.gif'),
      outputPath: gifOut,
      startTime: 0,
      duration: 1.5,
      fps: 10,
      includeSound: true,
      soundSource: customAudio,
      isPro: true
    });
    assert.strictEqual(gifRes.hasSound, true, 'Pro user attaching custom audio to GIF must succeed');
    assert.ok(fs.existsSync(gifOut.replace('.webp', '.opus')), 'Custom audio .opus must exist');
    console.log(`✅ Pro custom audio on GIF verified (${gifRes.soundSizeKb} KB .opus)`);

    // 4. Pro user with silent video (no audio track) gracefully produces silent sticker
    const silentOut = path.join(tmpDir, 'pro-silent-fallback.webp');
    const silentRes = await convertToSticker({
      inputSource: path.join(__dirname, 'public', 'samples', 'sample-bars.mp4'),
      outputPath: silentOut,
      startTime: 0,
      duration: 1.2,
      fps: 10,
      includeSound: true,
      isPro: true
    });
    assert.strictEqual(silentRes.hasSound, false, 'Silent video without custom audio should return hasSound: false');
    assert.strictEqual(silentRes.isCompliant, true, 'Visual WebP sticker should still be valid and compliant');
    console.log('✅ Silent video graceful fallback verified:', silentRes.soundSkippedReason);

    console.log('\n🎉 ALL SOUND STICKER TESTS PASSED! 🎉\n');
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (e) {}
  }
}

runSoundTests().catch(err => {
  console.error('Sound test failed:', err);
  process.exit(1);
});
