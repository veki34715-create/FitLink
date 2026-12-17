import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  centerCrop, decodePhoto, fitJpeg, parseRules, rulesHash, validRules,
} from '../engine.mjs';

test('URL rules round trip in canonical order, including boundary values', () => {
  for (const r of [
    { w: 1, h: 1, kb: 1 },
    { w: 600, h: 600, kb: 200 },
    { w: 4096, h: 1, kb: 10000 },
    { w: 1, h: 4096, kb: 10000 },
    { w: 4000, h: 3000, kb: 10000 },
  ]) {
    assert.equal(validRules(r), true);
    assert.deepEqual(parseRules(rulesHash(r)), r);
    assert.equal(rulesHash(r), `#w=${r.w}&h=${r.h}&kb=${r.kb}`);
  }
  assert.deepEqual(parseRules('#kb=80&h=150&w=100'), { w: 100, h: 150, kb: 80 });
});

test('rejects invalid numbers, missing fields, duplicates and extra data', () => {
  for (const bad of [null, {}, ...[
    { w: 0 }, { h: 4097 }, { w: 4097 }, { h: -1 }, { w: 4000, h: 3001 },
    { w: '123' }, { kb: NaN }, { kb: 0 }, { kb: 1.5 }, { kb: 10001 }, { w: Infinity },
  ].map(p => ({ w: 100, h: 100, kb: 10, ...p }))]) {
    assert.equal(validRules(bad), false);
    assert.throws(() => rulesHash(bad), RangeError);
  }
  for (const hash of [
    '', null, 'w=1&h=2&kb=3', '#w=1&h=1', '#w=1&w=1&kb=1',
    '#w=1&h=2&kb=3&kb=3', '#w=1&h=2&kb=3&file=portrait.jpg',
    '#w=1&h=2&kb=1.5', '#w=1&h=2&kb=0', '#w=1e2&h=2&kb=3',
    '#w=4000&h=3001&kb=3', '#w=1&h=2&kb=%3Cscript%3E', '#'.repeat(10000),
  ]) assert.equal(parseRules(hash), null);
});

test('crop fits the target ratio without stretching or leaving the source', () => {
  assert.deepEqual(centerCrop(800, 600, 400, 400), { sx: 100, sy: 0, sw: 600, sh: 600 });
  assert.deepEqual(centerCrop(600, 800, 400, 400, 2, -1, 2), { sx: 0, sy: 500, sw: 300, sh: 300 });
  for (const [sw, sh] of [[11, 9], [4500, 1000], [1, 123], [720, 1280]]) {
    for (const [w, h] of [[1, 1], [1, 4096], [4096, 1], [800, 600]]) {
      for (const zoom of [0, 1, 2.7, 4, 10]) {
        for (const pos of [-0.5, 0.1, 0.5, 1.5]) {
          const c = centerCrop(sw, sh, w, h, zoom, pos, 1 - pos);
          assert.ok(c.sw > 0 && c.sh > 0 && c.sx >= 0 && c.sy >= 0);
          assert.ok(c.sx + c.sw <= sw + 1e-8 && c.sy + c.sh <= sh + 1e-8);
          assert.ok(Math.abs((c.sw / c.sh) / (w / h) - 1) < 1e-8);
        }
      }
    }
  }
});

test('checks source limits and format before attempting to decode', async () => {
  await assert.rejects(decodePhoto({ size: 20 * 1024 * 1024 + 1 }), /20 MiB/);
  const spoof = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'fake.jpg', { type: 'image/jpeg' });
  await assert.rejects(decodePhoto(spoof), /valid JPG/);
  // A synthetic PNG header, never decoded or allocated at the declared dimensions.
  for (const [w, h] of [[8000, 5001], [32769, 1], [0, 100]]) {
    const header = Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000', 'hex');
    header.writeUInt32BE(w, 16);
    header.writeUInt32BE(h, 20);
    await assert.rejects(decodePhoto(new Blob([header])), /smaller photo/);
  }
});

test('cancellation stops a pending encode and invalid encoder output is rejected', async () => {
  const rules = { w: 600, h: 600, kb: 200 };
  let attempts = 0;
  const encoder = { toBlob(done) {
    attempts++;
    done(new Blob(['not a JPEG'], { type: 'image/jpeg' }));
  } };
  assert.equal(await fitJpeg(encoder, rules, () => false), null);
  assert.ok(attempts <= 1);
  await assert.rejects(fitJpeg(encoder, rules), /verification/);
  await assert.rejects(fitJpeg({ toBlob: done => done(null) }, rules), /create a JPG/);
});
