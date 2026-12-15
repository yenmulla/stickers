const ffmpeg = require('ffmpeg-static');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, 'public', 'logo.png');
const resDir = path.join(__dirname, 'android', 'app', 'src', 'main', 'res');

const sizes = {
  'mipmap-mdpi': { legacy: 48, adaptive: 108 },
  'mipmap-hdpi': { legacy: 72, adaptive: 162 },
  'mipmap-xhdpi': { legacy: 96, adaptive: 216 },
  'mipmap-xxhdpi': { legacy: 144, adaptive: 324 },
  'mipmap-xxxhdpi': { legacy: 192, adaptive: 432 }
};

for (const [folder, { legacy, adaptive }] of Object.entries(sizes)) {
  const dir = path.join(resDir, folder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'ic_launcher.png');
  const roundOut = path.join(dir, 'ic_launcher_round.png');
  const fgOut = path.join(dir, 'ic_launcher_foreground.png');
  const innerSize = Math.round(adaptive * 0.66);
  execSync(`"${ffmpeg}" -y -i "${src}" -vf "scale=${legacy}:${legacy}" "${out}"`);
  execSync(`"${ffmpeg}" -y -i "${src}" -vf "scale=${legacy}:${legacy}" "${roundOut}"`);
  execSync(`"${ffmpeg}" -y -i "${src}" -vf "format=rgba,scale=${innerSize}:${innerSize},pad=${adaptive}:${adaptive}:(ow-iw)/2:(oh-ih)/2:color=0x00000000" "${fgOut}"`);
  console.log(`Generated ${folder}/ic_launcher.png (${legacy}x${legacy}) & ic_launcher_foreground.png (${adaptive}x${adaptive})`);
}

// Also generate tray icon for default pack
const trayDst = path.join(__dirname, 'android', 'app', 'src', 'main', 'assets', 'tray.webp');
execSync(`"${ffmpeg}" -y -i "${src}" -vf "scale=96:96" "${trayDst}"`);
console.log('Updated starter tray.webp');

