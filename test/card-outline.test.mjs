import assert from 'node:assert/strict';
import test from 'node:test';
import { assessCard, detectCard, sameSide } from '../public/card-outline.js';

const width = 224;
const height = 162;

function frame(corners, card, background) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = corners.length > 0 && corners.every(([ax, ay], index) => {
        const [bx, by] = corners[(index + 1) % corners.length];
        return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
      });
      const i = (y * width + x) * 4;
      pixels.set(inside ? [card, card, card, 255] : [background, background, background, 255], i);
    }
  }
  return pixels;
}

test('card outline follows tilted and dark card edges and ignores weak candidates', () => {
  const examples = [
    { corners: [[36, 39], [188, 39], [188, 123], [36, 123]], card: 240, background: 65 },
    { corners: [[38, 60], [161, 24], [187, 108], [65, 145]], card: 240, background: 66 },
    { corners: [[30, 49], [185, 43], [181, 116], [36, 129]], card: 38, background: 175 }
  ];
  for (const { corners, card, background } of examples) {
    const detected = detectCard(frame(corners, card, background), width, height);
    assert.equal(detected?.length, 4);
    for (const [x, y] of corners) {
      assert.ok(detected.some(point => Math.hypot(x - point.x * width, y - point.y * height) < 7));
    }
  }
  assert.equal(detectCard(frame([], 240, 65), width, height), null);
  assert.equal(detectCard(frame([[90, 60], [134, 60], [134, 95], [90, 95]], 240, 65), width, height), null);
});

function printed(w, h, { blur = 0, light = 235, text = 30, seed = 1 } = {}) {
  const pixels = new Uint8ClampedArray(w * h * 4);
  let random = seed;
  const lines = Array.from({ length: 6 }, () => {
    random = (random * 9301 + 49297) % 233280;
    return { y: Math.floor(h * (.15 + .7 * random / 233280)), x0: Math.floor(w * .1), x1: Math.floor(w * (.35 + .5 * ((random * 7) % 233280) / 233280)) };
  });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let value = light;
      for (const line of lines) {
        if (x < line.x0 || x > line.x1) continue;
        const distance = Math.abs(y - line.y);
        const ink = distance < 2 && x % 5 < 3 ? 1 : 0;
        value = Math.min(value, light - (light - text) * ink);
      }
      pixels.set([value, value, value, 255], (y * w + x) * 4);
    }
  }
  if (!blur) return pixels;
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      let count = 0;
      for (let dy = -blur; dy <= blur; dy++) {
        for (let dx = -blur; dx <= blur; dx++) {
          const sx = Math.min(w - 1, Math.max(0, x + dx));
          const sy = Math.min(h - 1, Math.max(0, y + dy));
          sum += pixels[(sy * w + sx) * 4];
          count++;
        }
      }
      const value = sum / count;
      out.set([value, value, value, 255], (y * w + x) * 4);
    }
  }
  return out;
}

test('card quality separates sharp, blurred, dark and glaring photos', () => {
  const w = 360;
  const h = 210;
  const sharp = assessCard(printed(w, h), w, h);
  const blurred = assessCard(printed(w, h, { blur: 3 }), w, h);
  const dark = assessCard(printed(w, h, { light: 50, text: 10 }), w, h);
  const glare = assessCard(printed(w, h, { light: 255 }), w, h);
  assert.ok(sharp.sharpness > 6, `sharp ${sharp.sharpness}`);
  assert.ok(blurred.sharpness < sharp.sharpness * .7, `blurred ${blurred.sharpness}`);
  assert.ok(dark.brightness < 70);
  assert.ok(sharp.brightness > 150 && sharp.glare < .1);
  assert.ok(glare.glare > .1);
});

test('card fingerprint recognises the same side, an upside-down side and a different side', () => {
  const w = 360;
  const h = 210;
  const front = assessCard(printed(w, h, { seed: 1 }), w, h).signature;
  const again = assessCard(printed(w, h, { seed: 1, light: 205, text: 45 }), w, h).signature;
  const back = assessCard(printed(w, h, { seed: 77 }), w, h).signature;
  assert.ok(sameSide(front, again));
  assert.ok(sameSide(front, front.slice().reverse()));
  assert.ok(!sameSide(front, back));
  assert.ok(!sameSide(front, null));
});
