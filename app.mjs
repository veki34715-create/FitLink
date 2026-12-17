import { centerCrop, clamp, decodePhoto, drawCrop, fitJpeg, parseRules, rulesHash, validRules } from './engine.mjs';

const $ = id => document.getElementById(id);
const dimensions = [$('width'), $('height'), $('cap')];
const stage = $('preview');
const file = $('file');
const defaultRules = {w: 600, h: 600, kb: 200};
const defaultTitle = $('heading').firstChild.textContent;
const defaultSubtitle = $('subtitle').textContent;

let image = null;
let rules = null;
let locked = false;
let selection = 0;
let version = 0;
let encodeTimer;
let drag = null;
let x = .5, y = .5;
let copyAttempt = 0;

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}
function clearExport() {
  version++;
  clearTimeout(encodeTimer);
  const a = $('download');
  a.hidden = true;
  if (a.hasAttribute('href')) URL.revokeObjectURL(a.href);
  a.removeAttribute('href');
  $('status').textContent = '';
  $('after').hidden = true;
}
function resetCopy() {
  copyAttempt++;
  $('copy-label').textContent = 'Copy link';
  $('copy-status').textContent = 'Only the size settings are shared.';
  delete $('copy-status').dataset.copied;
}
function refreshRules(invalidLink = false) {
  resetCopy();
  const [w, h, kb] = dimensions.map(input => /^[0-9]+$/.test(input.value) ? Number(input.value) : NaN);
  const r = {w, h, kb};
  let message = '';
  const invalid = dimensions.map((_, i) => {
    const n = [w, h, kb][i];
    return !Number.isInteger(n) || n < 1 || n > (i === 2 ? 10000 : 4096);
  });
  if (invalidLink) message = 'This link has invalid requirements. Ask for a new link or enter your own settings.';
  else if (invalid[0] || invalid[1]) message = 'Use whole numbers from 1 to 4,096 pixels for width and height.';
  else if (invalid[2]) message = 'Enter a whole number from 1 to 10,000 KB.';
  else if (!validRules(r)) {
    message = 'Width × height must be at most 12 megapixels. Reduce one of the dimensions.';
    invalid[0] = invalid[1] = true;
  }
  dimensions.forEach((input, i) => input.setAttribute('aria-invalid', String(invalid[i])));
  rules = message ? null : r;
  $('rules-error').textContent = message;
  $('rules-error').hidden = !message;
  $('share-url').value = rules ? location.origin + location.pathname + rulesHash(r) : '';
  $('copy').disabled = !rules;
  $('locked-summary').textContent = rules ? w + ' × ' + h + ' px · JPG · ' + kb + ' KB max' : '';
  if (image) update();
  else clearExport();
}
function loadRules(defaults = defaultRules) {
  const given = parseRules(location.hash);
  locked = !!given;
  const bad = !given && !!location.hash;
  const r = given || defaults;
  dimensions.forEach((input, i) => {
    input.value = bad ? '' : [r.w, r.h, r.kb][i];
    input.disabled = locked;
  });
  document.body.classList.toggle('recipient', locked);
  $('locked').hidden = $('edit-rules').hidden = !locked;
  $('fields').hidden = $('share').hidden = $('format').hidden = locked;
  $('heading').firstChild.textContent = locked ? 'Your photo. ' : defaultTitle;
  $('heading').querySelector('em').textContent = locked ? 'The right fit.' : 'Photos that fit.';
  $('subtitle').textContent = locked ? 'Choose a photo, adjust the crop and download your JPG. Nothing is uploaded.' : defaultSubtitle;
  refreshRules(bad);
}
$('edit-rules').addEventListener('click', () => {
  const original = rules;
  history.replaceState(null, '', location.pathname);
  loadRules(original);
  $('width').focus();
});
window.addEventListener('hashchange', () => loadRules());
dimensions.forEach(input => input.addEventListener('input', () => refreshRules()));
$('swap').addEventListener('click', () => {
  const [w, h] = dimensions;
  [w.value, h.value] = [h.value, w.value];
  refreshRules();
});
$('share-url').addEventListener('click', event => event.currentTarget.select());
$('copy').addEventListener('click', async () => {
  if (!rules) return;
  const url = $('share-url');
  const attempt = ++copyAttempt;
  try {
    await navigator.clipboard.writeText(url.value);
    if (attempt !== copyAttempt) return;
    $('copy-label').textContent = 'Copied!';
    $('copy-status').textContent = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      ? 'Copied a local link. Host the site to share across devices.' : 'Link copied. Share it with your group.';
    $('copy-status').dataset.copied = '';
    setTimeout(() => { if (attempt === copyAttempt) resetCopy(); }, 6000);
  } catch {
    if (attempt !== copyAttempt) return;
    url.focus();
    url.select();
    url.setSelectionRange(0, url.value.length);
    $('copy-status').textContent = 'Copy the selected link manually (Ctrl+C, ⌘C or press and hold).';
  }
});

function crop() {
  return centerCrop(image.width, image.height, rules.w, rules.h, Number($('zoom').value), x, y);
}
function defaultCrop() {
  x = .5;
  y = .5;
  drag = null;
  $('zoom').value = '1';
}
function update() {
  clearExport();
  if (!image) return;
  showError('');
  stage.hidden = !rules;
  $('enlarged').hidden = true;
  if (!rules) {
    showError('Check the photo requirements first.');
    return;
  }
  const rect = crop();
  const scale = 1024 / Math.max(rules.w, rules.h);
  const pw = Math.max(1, Math.round(rules.w * scale));
  const ph = Math.max(1, Math.round(rules.h * scale));
  if (stage.width !== pw) stage.width = pw;
  if (stage.height !== ph) stage.height = ph;
  $('enlarged').hidden = rect.sw >= rules.w - .001;
  $('pan-hint').textContent = image.width - rect.sw < .001 && image.height - rect.sh < .001
    ? 'Zoom in to reposition the photo.'
    : 'Drag the photo or use the arrow keys to reposition.';
  $('zoom-value').textContent = Number($('zoom').value).toFixed(2) + '×';
  try {
    drawCrop(stage, image, rect);
  } catch (error) {
    showError(error.message);
    return;
  }
  const ticket = version;
  const r = rules;
  const current = () => version === ticket;
  $('status').textContent = 'Checking your JPG…';
  // Avoid running a full-size encode on every frame of a pointer gesture.
  encodeTimer = setTimeout(async () => {
    const output = document.createElement('canvas');
    try {
      output.width = r.w;
      output.height = r.h;
      drawCrop(output, image, rect);
      const blob = await fitJpeg(output, r, current);
      if (!current() || !blob) return;
      const link = $('download');
      link.href = URL.createObjectURL(blob);
      link.download = 'fitlink-' + r.w + 'x' + r.h + '.jpg';
      link.hidden = false;
      const size = (blob.size / 1000).toLocaleString('en-US', {maximumFractionDigits: 3});
      $('status').textContent = '✓ Verified · ' + r.w + ' × ' + r.h + ' px · ' + size + ' KB';
      $('after').hidden = !locked;
    } catch (error) {
      if (current()) {
        $('status').textContent = '';
        showError(error.message);
      }
    } finally { output.width = output.height = 0; }
  }, 125);
}
function editing(active) {
  $('photo').classList.toggle('editing', active);
  $('editor').hidden = !active;
  $('empty').hidden = $('empty-foot').hidden = active;
  $('choose-label').textContent = active ? 'Change photo' : 'Choose photo';
}
function removePhoto() {
  selection++;
  clearExport();
  image?.close?.();
  image = null;
  stage.width = stage.height = 0;
  defaultCrop();
  showError('');
  editing(false);
}
async function choose(input) {
  if (!input) return;
  removePhoto();
  const ticket = selection;
  $('status').textContent = 'Opening photo…';
  try {
    const next = input === $('art') ? input : await decodePhoto(input);
    if (ticket !== selection) {
      next.close?.();
      return;
    }
    image = next;
    editing(true);
    update();
  } catch (error) {
    if (ticket === selection) {
      $('status').textContent = '';
      showError(error.message);
    }
  }
}

$('choose').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  const input = file.files[0];
  file.value = '';
  choose(input);
});
$('sample').addEventListener('click', () => choose($('art')));
$('clear').addEventListener('click', () => {
  removePhoto();
  $('choose').focus();
});
$('reset').addEventListener('click', () => { defaultCrop(); update(); });
$('zoom').addEventListener('input', update);
const zone = $('photo');
zone.addEventListener('dragover', event => {
  event.preventDefault();
  zone.dataset.drag = '';
});
zone.addEventListener('dragleave', event => {
  if (!zone.contains(event.relatedTarget)) delete zone.dataset.drag;
});
zone.addEventListener('drop', event => {
  event.preventDefault();
  delete zone.dataset.drag;
  choose(event.dataTransfer.files[0]);
});

stage.addEventListener('pointerdown', event => {
  if (!image || !rules || event.button !== 0 || drag) return;
  stage.setPointerCapture(event.pointerId);
  const rect = stage.getBoundingClientRect();
  const frame = crop();
  const travelX = image.width - frame.sw;
  const travelY = image.height - frame.sh;
  drag = {
    id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y,
    dx: travelX > .001 ? frame.sw / (rect.width * travelX) : 0,
    dy: travelY > .001 ? frame.sh / (rect.height * travelY) : 0
  };
});
stage.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  const sx = clamp(drag.x - (event.clientX - drag.startX) * drag.dx);
  const sy = clamp(drag.y - (event.clientY - drag.startY) * drag.dy);
  if (sx === x && sy === y) return;
  x = sx;
  y = sy;
  update();
});
stage.addEventListener('lostpointercapture', () => { drag = null; });
stage.addEventListener('keydown', event => {
  const movement = { ArrowRight: [-1,0], ArrowLeft: [1,0], ArrowDown: [0,-1], ArrowUp: [0,1] }[event.key];
  if (!movement) return;
  event.preventDefault();
  const step = event.shiftKey ? .1 : .025;
  x = clamp(x + movement[0] * step);
  y = clamp(y + movement[1] * step);
  update();
});
$('help').addEventListener('click', () => $('guide').showModal());
$('close').addEventListener('click', () => $('guide').close());

// Original miniature coastal print, also the local sample image. No external files.
function paintSample() {
  const ctx = $('art').getContext('2d');
  if (!ctx) {
    $('sample').hidden = true;
    return;
  }
  const shape = (color, path) => {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(path));
  };
  const rect = (color, ...bounds) => { ctx.fillStyle = color; ctx.fillRect(...bounds); };
  const sky = ctx.createLinearGradient(0, 0, 0, 330);
  sky.addColorStop(0, '#9ccbcc');
  sky.addColorStop(1, '#ffe4b2');
  rect(sky, 0, 0, 760, 536);
  ctx.fillStyle = '#fff2bf';
  ctx.beginPath();
  ctx.arc(512, 157, 85, 0, Math.PI * 2);
  ctx.fill();
  shape('#699a9b','M0 235 L75 191 L145 235 L258 175 L353 237 L419 224 L471 249 L550 210 L624 256 L702 200 L760 180 V301 H0Z');
  rect('#478e93', 0, 280, 760, 256);
  shape('#2c6269','M0 115 Q77 130 127 203 L210 223 L281 268 L371 285 L376 299 L0 320Z');
  shape('#20646c','M760 182 L686 218 L620 294 L570 311 L760 320Z');
  shape('#f6cb84','M760 324 Q583 322 638 338 Q711 350 487 385 Q228 427 477 536 H760Z');
  shape('#eb8751','M760 350 L685 361 L646 408 L571 423 L528 493 L430 536 H760Z');
  shape('#154f51','M0 267 L102 299 L194 372 L281 400 L315 443 L347 474 L450 536 H0Z');
  shape('#fff2cd','M466 318 L466 242 Q427 300 422 318Z M475 318 V260 L507 318Z');
  shape('#193e45','M416 324 H514 L501 337 H430Z');
  for (const [px,py,width] of [[409,351,90],[521,310,33],[333,382,62],[340,332,37],[294,356,80],[529,369,46],[227,322,35],[350,411,53]]) {
    rect('#a7d6ca', px, py, width, 3);
  }
  for (const [px,py,h] of [[63,395,237],[110,398,107],[173,435,185],[212,457,87],[706,493,164],[664,523,106]]) {
    const w = h * .12;
    ctx.fillStyle = '#113f42';
    ctx.beginPath();
    ctx.ellipse(px,py-h*.55,w,h*.48,0,0,2*Math.PI);
    ctx.fill();
    rect('#113f42',px-4,py-h*.55,8,h*.68);
  }
}
paintSample();
loadRules();
