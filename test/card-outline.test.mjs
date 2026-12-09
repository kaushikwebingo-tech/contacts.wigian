import assert from 'node:assert/strict';
import test from 'node:test';
import { detectCard } from '../public/card-outline.js';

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
