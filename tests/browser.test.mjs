import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { get } from 'node:http';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createPreview } from '../scripts/serve.mjs';
import { site } from '../scripts/files.mjs';

const server = createPreview(new URL('../dist/', import.meta.url), '/FitLink/');
let browser, origin, base;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  base = origin + '/FitLink/';
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  console.log('Chromium ' + browser.version());
});

after(async () => {
  await browser?.close();
  server.close();
});

// Track every HTTP request, including requests that fail. Never send test data
// off-device, even if a future regression adds a third-party dependency.
async function open(t, suffix = '', { width = 1280, denyClipboard = false } = {}) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: 850 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block',
  });
  const errors = [];
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'page errors or unexpected network activity');
  });
  if (denyClipboard) {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
      } });
    });
  } else {
    await context.grantPermissions(['clipboard-write', 'clipboard-read'], { origin });
  }
  let loaded = false;
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return route.continue();
    if (req.method() === 'GET' && url.origin === origin && url.pathname.startsWith('/FitLink/')
      && (url.pathname === '/FitLink/' || site.has(url.pathname.slice('/FitLink/'.length)))
      && (!loaded || url.pathname === '/FitLink/icon.svg')) return route.continue();
    errors.push(req.method() + ' ' + req.url());
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(base + suffix);
  loaded = true;
  return page;
}

async function assertFits(page) {
  const { doc, view } = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  assert.equal(view, page.viewportSize().width);
  assert.ok(doc <= view, `page width ${doc} exceeds viewport ${view}`);
}

// No file fixtures from users: synthesize each format with the real browser encoder.
async function photo(page, mimeType = 'image/png', style = 'bands') {
  const url = await page.evaluate(({ mimeType, style }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');
    if (style === 'noise') {
      const data = ctx.createImageData(900, 600);
      let seed = 42;
      for (let i = 0; i < data.data.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
      }
      ctx.putImageData(data, 0, 0);
    } else {
      ctx.fillStyle = '#e21926';
      ctx.fillRect(0, 0, 300, 600);
      ctx.fillStyle = '#1843e6';
      ctx.fillRect(600, 0, 300, 600);
      // A transparent center should become white in the JPEG.
    }
    return canvas.toDataURL(mimeType);
  }, { mimeType, style });
  assert.ok(url.startsWith('data:' + mimeType + ';'));
  return { name: 'private-test.' + mimeType.split('/')[1], mimeType,
    buffer: Buffer.from(url.split(',')[1], 'base64') };
}

async function ready(page, previous = '') {
  await page.waitForFunction(old => {
    const el = document.getElementById('download');
    return el.getClientRects().length && el.href.startsWith('blob:') && el.href !== old;
  }, previous);
  return page.getAttribute('#download', 'href');
}

async function readOutput(page, w, h, kb) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const bytes = await readFile(await file.path());
  assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8');
  assert.equal(bytes.subarray(-2).toString('hex'), 'ffd9');
  assert.match(file.suggestedFilename(), /\.jpe?g$/i);
  assert.ok(bytes.length <= kb * 1000, `over cap: ${bytes.length} bytes`);
  const result = await page.evaluate(async base64 => {
    const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
    const out = document.createElement('canvas');
    out.width = image.width;
    out.height = image.height;
    const ctx = out.getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const px = x => [...ctx.getImageData(out.width * x, out.height / 2, 1, 1).data];
    return { width: out.width, height: out.height, left: px(0.1), center: px(0.5), right: px(0.9) };
  }, bytes.toString('base64'));
  assert.equal(result.width, w);
  assert.equal(result.height, h);
  return result;
}

test('preview serves only site assets, not repository files or uploads', async () => {
  assert.equal((await fetch(base + 'package.json')).status, 404);
  assert.equal((await fetch(base + '.env')).status, 404);
  assert.equal((await fetch(base, { method: 'POST', body: 'test' })).status, 405);
  const response = await new Promise((resolve, reject) => {
    get(base, { headers: { Host: 'untrusted.invalid' } }, resolve).on('error', reject);
  });
  response.resume();
  assert.equal(response.statusCode, 403);
  const module = await fetch(base + 'engine.mjs', { method: 'HEAD' });
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /javascript/);
});

test('organizer copies canonical dimensions, recipient opens locked rules on mobile', async t => {
  const page = await open(t);
  await page.fill('#width', '480');
  await page.fill('#height', '640');
  await page.fill('#cap', '80');
  await page.click('#copy');
  const expected = base + '#w=480&h=640&kb=80';
  await page.waitForFunction(async url => await navigator.clipboard.readText() === url, expected);
  assert.equal(await page.inputValue('#share-url'), expected);
  const phone = await open(t, expected.slice(base.length), { width: 375 });
  await phone.waitForSelector('#edit-rules');
  assert.ok(!await phone.isVisible('#width') || !await phone.isEditable('#width'));
  await assertFits(phone);
  await phone.setInputFiles('#file', await photo(phone, 'image/webp'));
  await ready(phone);
  await assertFits(phone);
  await readOutput(phone, 480, 640, 80);
  await phone.click('#edit-rules');
  assert.equal(await phone.inputValue('#height'), '640');
  assert.ok(await phone.isEditable('#width'));
});

test('clipboard denial leaves a usable manual link; invalid rules disable sharing', async t => {
  const page = await open(t, '', { width: 320, denyClipboard: true });
  await page.fill('#width', '500');
  await page.fill('#height', '500');
  await page.fill('#cap', '95');
  await page.click('#copy');
  await page.waitForFunction(() => document.getElementById('copy-status').textContent.includes('manually'));
  const selected = await page.locator('#share-url').evaluate(input =>
    input.value.substring(input.selectionStart, input.selectionEnd));
  assert.equal(selected, base + '#w=500&h=500&kb=95');
  await assertFits(page);
  await page.fill('#width', '4096');
  await page.fill('#height', '4096');
  await page.waitForSelector('#rules-error');
  assert.ok(await page.isDisabled('#copy'));
  assert.ok(!await page.isVisible('#download'));
  await assertFits(page);
});

test('PNG becomes a checked JPEG; zoom, reset and replacement invalidate stale output', async t => {
  const page = await open(t, '#w=600&h=600&kb=200');
  await page.setInputFiles('#file', await photo(page));
  const first = await ready(page);
  const { left, center, right } = await readOutput(page, 600, 600, 200);
  assert.ok(left[0] > 170 && right[2] > 170 && center.slice(0, 3).every(v => v > 240));
  for (let i = 0; i < 5; i++) await page.locator('#preview').press('Shift+ArrowLeft');
  const moved = await ready(page, first);
  const shifted = await readOutput(page, 600, 600, 200);
  assert.ok(shifted.left.slice(0, 3).every(v => v > 240));
  await page.click('#reset');
  const reset = await ready(page, moved);
  await page.locator('#zoom').press('End');
  const zoomed = await ready(page, reset);
  const crop = await readOutput(page, 600, 600, 200);
  assert.ok(crop.left.slice(0, 3).every(v => v > 240));
  await page.click('#reset');
  await ready(page, zoomed);
  assert.equal((await readOutput(page, 600, 600, 200)).left[0], left[0]);
  await page.setInputFiles('#file', { name: 'fake.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('<svg></svg>') });
  await page.waitForSelector('#error');
  assert.ok(!await page.isVisible('#download'));
  assert.ok(!await page.getAttribute('#download', 'href'));
});

test('noisy JPEG is recompressed to the decimal KB cap; impossible limits fail closed', async t => {
  const page = await open(t, '#w=600&h=600&kb=30');
  const noisy = await photo(page, 'image/jpeg', 'noise');
  assert.ok(noisy.buffer.length > 30000);
  await page.setInputFiles('#file', noisy);
  await ready(page);
  await readOutput(page, 600, 600, 30);
  await page.click('#edit-rules');
  await page.fill('#cap', '1');
  await page.waitForSelector('#error');
  assert.match(await page.textContent('#error'), /limit|size/i);
  assert.ok(!await page.isVisible('#download'));
  assert.ok(!await page.getAttribute('#download', 'href'));
});

test('invalid links cannot silently produce a download; the built-in sample works offline', async t => {
  const page = await open(t, '#w=600&h=600&kb=80&kb=1');
  await page.waitForSelector('#rules-error');
  assert.ok(await page.isDisabled('#copy'));
  assert.ok(!await page.isVisible('#download'));
  const other = await open(t, '#w=300&h=300&kb=80', { width: 320 });
  await other.context().setOffline(true);
  await other.click('#sample');
  await ready(other);
  await assertFits(other);
  await readOutput(other, 300, 300, 80);
  await other.click('#help');
  await other.waitForSelector('#guide');
  await other.keyboard.press('Escape');
  assert.ok(!await other.isVisible('#guide'));
});

test('a late callback from an older crop cannot replace the latest download', async t => {
  const page = await open(t);
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      HTMLCanvasElement.prototype.toBlob = encode;
      encode.call(this, blob => {
        window.releaseOld = () => callback(blob);
      }, ...args);
    };
  });
  await page.setInputFiles('#file', await photo(page));
  await page.waitForFunction(() => typeof window.releaseOld === 'function');
  await page.fill('#width', '450');
  await page.fill('#height', '330');
  const current = await ready(page);
  await page.evaluate(async () => {
    window.releaseOld();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await page.getAttribute('#download', 'href'), current);
  await readOutput(page, 450, 330, 200);
});

test('fragment navigation never reuses a stale file, and sharing strips query parameters', async t => {
  const page = await open(t, '?campaign=test');
  assert.equal(await page.inputValue('#share-url'), base + '#w=600&h=600&kb=200');
  await page.click('#sample');
  const first = await ready(page);
  await page.evaluate(() => { location.hash = '#w=360&h=400&kb=50'; });
  await page.waitForSelector('#edit-rules');
  await ready(page, first);
  await readOutput(page, 360, 400, 50);
  await page.evaluate(() => { location.hash = '#w=zero&h=400&kb=50'; });
  await page.waitForSelector('#rules-error');
  assert.ok(!await page.getAttribute('#download', 'href'));
  assert.ok(await page.isDisabled('#copy'));
});

test('removing a photo clears the canvas, releases the file URL and retains the rules', async t => {
  const page = await open(t, '#w=960&h=720&kb=100', { width: 320 });
  await page.evaluate(() => {
    const revoke = URL.revokeObjectURL;
    window.released = [];
    URL.revokeObjectURL = url => {
      window.released.push(url);
      revoke.call(URL, url);
    };
  });
  const image = await photo(page);
  await page.setInputFiles('#file', image);
  const old = await ready(page);
  assert.ok(await page.isVisible('#enlarged'));
  await assertFits(page);
  await page.click('#clear');
  assert.ok(!await page.isVisible('#download'));
  assert.ok(!await page.getAttribute('#download', 'href'));
  assert.ok(await page.evaluate(url => window.released.includes(url), old));
  assert.equal(await page.locator('#preview').evaluate(el => el.width * el.height), 0);
  assert.equal(await page.inputValue('#file'), '');
  assert.ok(await page.isVisible('#sample'));
  await page.setInputFiles('#file', image);
  await ready(page, old);
  await readOutput(page, 960, 720, 100);
});

test('phone-style JPEG orientation is applied before the crop', async t => {
  const page = await open(t, '#w=400&h=600&kb=100');
  const input = await photo(page, 'image/jpeg');
  // Minimal synthetic EXIF APP1: big-endian TIFF, orientation 6 (90° clockwise).
  const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000', 'hex');
  input.buffer = Buffer.concat([input.buffer.subarray(0, 2), exif, input.buffer.subarray(2)]);
  await page.setInputFiles('#file', input);
  await ready(page);
  const [top, bottom] = await page.locator('#preview').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    return [0.1, 0.9].map(y => [...ctx.getImageData(canvas.width / 2, canvas.height * y, 1, 1).data]);
  });
  assert.ok(top[0] > 170 && top[2] < 80);
  assert.ok(bottom[2] > 170 && bottom[0] < 80);
  await readOutput(page, 400, 600, 100);
});
