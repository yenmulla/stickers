/**
 * WhatsApp Sticker EXIF Metadata Injector
 * WhatsApp expects animated and static WebP stickers to follow specific EXIF tagging
 * containing JSON metadata with sticker-pack-id, name, publisher, and emojis.
 */

function createWhatsAppExif(metadata = {}) {
  const payload = {
    'sticker-pack-id': metadata.packId || `pack-${Date.now()}`,
    'sticker-pack-name': metadata.packName || 'Twitter Sticker',
    'sticker-pack-publisher': metadata.author || 'Twitter Sticker Maker',
    'emojis': Array.isArray(metadata.emojis) ? metadata.emojis : (metadata.emojis ? [metadata.emojis] : ['⚡', '🐦']),
    'android-app-store-link': 'https://play.google.com/store/apps/details?id=com.whatsapp',
    'ios-app-store-link': 'https://apps.apple.com/app/whatsapp-messenger/id310633997'
  };

  const jsonStr = JSON.stringify(payload);
  const jsonBuf = Buffer.from(jsonStr, 'utf8');

  // WhatsApp Exif TIFF structure:
  // Little-endian header ('II*') + 1 IFD entry with tag 0x5741 ('WA')
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2A, 0x00, // II * \0
    0x08, 0x00, 0x00, 0x00, // Offset to first IFD (8)
    0x01, 0x00,             // Number of directory entries: 1
    0x41, 0x57,             // Tag: 0x5741 ('WA' for WhatsApp)
    0x07, 0x00,             // Type: UNDEFINED (7)
    0x00, 0x00, 0x00, 0x00, // Length (placeholder for jsonBuf.length)
    0x16, 0x00, 0x00, 0x00  // Offset to payload: 22 bytes from TIFF start (0x16)
  ]);

  exifAttr.writeUInt32LE(jsonBuf.length, 14);

  return Buffer.concat([exifAttr, jsonBuf]);
}

// A see-through 1x1 WebP image (VP8L chunk only)
const TRANSPARENT_PIXEL = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64').subarray(12);

function webpChunk(name, data) {
  const header = Buffer.alloc(8);
  header.write(name, 0, 4, 'ascii');
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
}

/**
 * WhatsApp refuses a whole animated pack when one sticker in it doesn't move. A still picture therefore gets a second
 * frame, one see-through pixel, which makes it count as animated without changing how it looks.
 * Pictures that are already animated are returned as they are.
 */
function ensureAnimated(webpBuffer) {
  if (webpBuffer.toString('ascii', 0, 4) !== 'RIFF' || webpBuffer.toString('ascii', 8, 12) !== 'WEBP') return webpBuffer;

  const imageChunks = [];
  let width = 512;
  let height = 512;
  for (let pos = 12; pos + 8 <= webpBuffer.length;) {
    const name = webpBuffer.toString('ascii', pos, pos + 4);
    const size = webpBuffer.readUInt32LE(pos + 4);
    if (name === 'ANIM' || name === 'ANMF') return webpBuffer;
    if (name === 'VP8X') {
      width = webpBuffer.readUIntLE(pos + 12, 3) + 1;
      height = webpBuffer.readUIntLE(pos + 15, 3) + 1;
    }
    if (['ALPH', 'VP8 ', 'VP8L'].includes(name)) imageChunks.push(webpBuffer.subarray(pos, pos + 8 + size + (size % 2)));
    pos += 8 + size + (size % 2);
  }
  if (!imageChunks.length) return webpBuffer;

  const frame = (frameWidth, frameHeight, chunks) => {
    const header = Buffer.alloc(16); // position 0,0 and "draw on top of the previous frame"
    header.writeUIntLE(frameWidth - 1, 6, 3);
    header.writeUIntLE(frameHeight - 1, 9, 3);
    header.writeUIntLE(1000, 12, 3); // milliseconds
    return webpChunk('ANMF', Buffer.concat([header, ...chunks]));
  };
  const canvas = Buffer.alloc(10);
  canvas[0] = 0x12; // animated, with transparency
  canvas.writeUIntLE(width - 1, 4, 3);
  canvas.writeUIntLE(height - 1, 7, 3);

  const body = Buffer.concat([
    Buffer.from('WEBP'),
    webpChunk('VP8X', canvas),
    webpChunk('ANIM', Buffer.alloc(6)), // no background colour, repeat forever
    frame(width, height, imageChunks),
    frame(1, 1, [TRANSPARENT_PIXEL])
  ]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 4, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function injectWhatsAppMetadata(webpBuffer, metadata = {}) {
  try {
    const exifData = createWhatsAppExif(metadata);

    // Validate RIFF WEBP header
    if (webpBuffer.toString('ascii', 0, 4) !== 'RIFF' || webpBuffer.toString('ascii', 8, 12) !== 'WEBP') {
      return webpBuffer;
    }

    const exifChunkSize = exifData.length;
    const pad = (exifChunkSize % 2 !== 0) ? Buffer.from([0x00]) : Buffer.alloc(0);

    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write('EXIF', 0, 4, 'ascii');
    chunkHeader.writeUInt32LE(exifChunkSize, 4);

    const fullExifChunk = Buffer.concat([chunkHeader, exifData, pad]);

    const firstChunkFourCC = webpBuffer.toString('ascii', 12, 16);
    let newBuffer;

    if (firstChunkFourCC === 'VP8X') {
      // Set EXIF flag in VP8X chunk (flags are at offset 20, bit 3 is EXIF flag: 0x08)
      const modifiedWebp = Buffer.from(webpBuffer);
      modifiedWebp[20] = modifiedWebp[20] | 0x08;
      newBuffer = Buffer.concat([modifiedWebp, fullExifChunk]);
    } else {
      // Prepend a valid 512x512 VP8X chunk with EXIF (0x08) and Alpha (0x10) flags
      const vp8xChunk = Buffer.from([
        0x56, 0x50, 0x38, 0x58, // 'VP8X'
        0x0A, 0x00, 0x00, 0x00, // Chunk size: 10 bytes
        0x18, 0x00, 0x00, 0x00, // Flags: EXIF (0x08) | Alpha (0x10)
        0xFF, 0x01, 0x00,       // Canvas width - 1: 511 (0x0001FF LE)
        0xFF, 0x01, 0x00        // Canvas height - 1: 511 (0x0001FF LE)
      ]);
      newBuffer = Buffer.concat([
        webpBuffer.slice(0, 12),
        vp8xChunk,
        webpBuffer.slice(12),
        fullExifChunk
      ]);
    }

    // Update RIFF total size at offset 4
    newBuffer.writeUInt32LE(newBuffer.length - 8, 4);
    return newBuffer;
  } catch (err) {
    console.error('Error injecting EXIF metadata:', err);
    return webpBuffer;
  }
}

module.exports = {
  createWhatsAppExif,
  ensureAnimated,
  injectWhatsAppMetadata
};

