/** Pure URL and image geometry helpers; also used by the tests. */
export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
export const MAX_SOURCE_PIXELS = 40_000_000;
export const MAX_OUTPUT_PIXELS = 12_000_000;
const integer = (n, limit) => Number.isInteger(n) && n >= 1 && n <= limit;
export const validRules = (r) => !!r && integer(r.w, 4096) && integer(r.h, 4096)
  && r.w * r.h <= MAX_OUTPUT_PIXELS && integer(r.kb, 10000);

export function parseRules(hash) {
  if (typeof hash !== 'string' || hash.length > 64 || !/^#(?:[a-z]+=[1-9]\d*&){2}[a-z]+=[1-9]\d*$/.test(hash)) return null;
  const query = new URLSearchParams(hash.slice(1));
  const result = { w: Number(query.get('w')), h: Number(query.get('h')), kb: Number(query.get('kb')) };
  return validRules(result) ? result : null;
}

export function rulesHash(r) {
  if (!validRules(r)) throw new RangeError('Invalid photo rules.');
  return '#w=' + r.w + '&h=' + r.h + '&kb=' + r.kb;
}

export const clamp = (n, lower = 0, upper = 1) => Math.min(upper, Math.max(lower, n));

// x and y describe the position within the *remaining* travel, never leaving empty edges.
export function centerCrop(sw, sh, w, h, zoom = 1, x = 0.5, y = 0.5) {
  const scale = Math.min(sw / w, sh / h) / clamp(zoom, 1, 4);
  const width = Math.min(sw, w * scale);
  const height = Math.min(sh, h * scale);
  return { sx: (sw - width) * clamp(x), sy: (sh - height) * clamp(y), sw: width, sh: height };
}

function readDimensions(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const code = (i) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (bytes.length < 24) return null;
  if (data.getUint32(0) === 0x89504e47 && data.getUint32(4) === 0x0d0a1a0a && code(12) === 'IHDR') {
    return [data.getUint32(16), data.getUint32(20), 'image/png'];
  }
  if (bytes.length >= 30 && code(0) === 'RIFF' && code(8) === 'WEBP') {
    switch (code(12)) {
      case 'VP8X': {
        const u24 = (i) => bytes[i] + (bytes[i+1] << 8) + (bytes[i+2] << 16);
        return [u24(24) + 1, u24(27) + 1, 'image/webp'];
      }
      case 'VP8 ': return [data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff, 'image/webp'];
      case 'VP8L': {
        const bits = data.getUint32(21, true);
        return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, 'image/webp'];
      }
    }
  }
  if (data.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 8 < bytes.length;) {
      if (bytes[i++] !== 0xff) break;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9 || i + 7 > bytes.length) break;
      const len = data.getUint16(i);
      if (len < 2 || i + len > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return [data.getUint16(i + 5), data.getUint16(i + 3), 'image/jpeg'];
      }
      i += len;
    }
  }
  return null;
}

const supported = (w,h) => w > 0 && h > 0 && w * h <= MAX_SOURCE_PIXELS && w <= 32768 && h <= 32768;
export async function decodePhoto(file) {
  if (file.size > MAX_SOURCE_BYTES) throw Error('That photo is over 20 MiB. Choose a smaller file.');
  const header = readDimensions(new Uint8Array(await file.arrayBuffer()));
  if (!header) throw Error('Choose a valid JPG, PNG or WebP photo. Other formats are not supported.');
  const [w,h,mime] = header;
  if (!supported(w,h)) throw Error('Choose a smaller photo: up to 40 megapixels and 32,768 pixels per side.');
  // Never rely on a filename or attacker-controlled MIME type; in particular, do not load SVG.
  const source = file.slice(0, file.size, mime);
  let img;
  try {
    if (typeof createImageBitmap === 'function') img = await createImageBitmap(source);
    else {
      const url = URL.createObjectURL(source);
      try {
        img = new Image();
        img.src = url;
        await img.decode();
      } finally { URL.revokeObjectURL(url); }
    }
  } catch {
    throw Error('This photo could not be opened. Try another JPG, PNG or WebP file.');
  }
  if (!supported(img.width,img.height)) {
    img.close?.();
    throw Error('The decoded photo is too large for this editor.');
  }
  return img;
}

export function drawCrop(canvas, img, crop) {
  const ctx = canvas.getContext('2d', {alpha:false});
  if (!ctx) throw Error('Your browser ran out of drawing space. Try smaller dimensions.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
}

function asJpeg(canvas, quality) {
  return new Promise((resolve,reject) => canvas.toBlob((blob) => {
    if (blob?.type === 'image/jpeg' && blob.size) resolve(blob);
    else reject(Error('Could not create a JPG here. Try a smaller size or a different browser.'));
  }, 'image/jpeg', quality / 100));
}

// A bounded search never silently reduces dimensions to satisfy a size cap.
export async function fitJpeg(canvas, rules, current = () => true) {
  if (!validRules(rules)) throw Error('Check the photo rules first.');
  const cap = rules.kb * 1000;
  let lo = 1, hi = 95, best = null;
  const bestTry = await asJpeg(canvas, hi);
  if (!current()) return null;
  if (bestTry.size <= cap) best = bestTry;
  else {
    hi--;
    while (lo <= hi && current()) {
      const q = Math.floor((lo + hi) / 2);
      const candidate = await asJpeg(canvas, q);
      if (candidate.size <= cap) {
        best = candidate;
        lo = q + 1;
      } else hi = q - 1;
    }
  }
  if (!current()) return null;
  if (!best) throw Error('This photo cannot fit that limit at the required dimensions. Try a different photo, a smaller size or a higher KB limit.');
  const check = readDimensions(new Uint8Array(await best.arrayBuffer()));
  if (!check || check[0] !== rules.w || check[1] !== rules.h || check[2] !== 'image/jpeg' || best.size > cap) {
    throw Error('The JPG did not pass verification. Try another photo.');
  }
  return best;
}
