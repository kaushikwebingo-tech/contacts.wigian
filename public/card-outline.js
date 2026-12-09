const step = Math.PI / 60;
const angles = Array.from({ length: 60 }, (_, index) => ({
  cos: Math.cos(index * step), sin: Math.sin(index * step)
}));

function edges(rgba, width, height) {
  const gray = new Uint8Array(width * height);
  const strength = new Uint16Array(gray.length);
  const points = [];
  for (let i = 0; i < gray.length; i++) {
    const pixel = 4 * i;
    gray[i] = (77 * rgba[pixel] + 150 * rgba[pixel + 1] + 29 * rgba[pixel + 2]) >> 8;
  }
  // Smooth single-pixel stair steps along angled card edges.
  const smooth = new Uint8Array(gray.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const center = gray[i - 1] + 2 * gray[i] + gray[i + 1];
      const above = gray[i - width - 1] + 2 * gray[i - width] + gray[i - width + 1];
      const below = gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1];
      smooth[i] = (above + 2 * center + below) >> 4;
    }
  }
  for (let y = 3; y < height - 3; y++) {
    for (let x = 3; x < width - 3; x++) {
      const i = y * width + x;
      const left = smooth[i - width - 1] + 2 * smooth[i - 1] + smooth[i + width - 1];
      const right = smooth[i - width + 1] + 2 * smooth[i + 1] + smooth[i + width + 1];
      const top = smooth[i - width - 1] + 2 * smooth[i - width] + smooth[i - width + 1];
      const bottom = smooth[i + width - 1] + 2 * smooth[i + width] + smooth[i + width + 1];
      const dx = right - left;
      const dy = bottom - top;
      const magnitude = Math.abs(dx) + Math.abs(dy);
      if (magnitude < 105) continue;
      strength[i] = magnitude;
      if (magnitude < 145 || (x + y) % 2) continue;
      let angle = Math.atan2(dy, dx);
      if (angle < 0) angle += Math.PI;
      if (angle >= Math.PI) angle -= Math.PI;
      points.push({ x, y, direction: Math.round(angle / step) % 60 });
    }
  }
  return { strength, points };
}

function findLines(points, width, height) {
  const offset = Math.ceil(Math.hypot(width, height) / 2) + 2;
  const bins = 2 * offset + 1;
  const votes = new Uint16Array(60 * bins);
  const halfX = width / 2;
  const halfY = height / 2;
  for (const { x, y, direction } of points) {
    for (let delta = -4; delta <= 4; delta++) {
      const i = (direction + delta + 60) % 60;
      const { cos, sin } = angles[i];
      const rho = Math.round((x - halfX) * cos + (y - halfY) * sin);
      votes[i * bins + rho + offset]++;
    }
  }

  // Find parallel pairs on opposite sides of the guide center.
  const peaks = [];
  const minimum = Math.max(12, Math.min(width, height) * .12);
  for (let i = 0; i < 60; i++) {
    const { cos, sin } = angles[i];
    const row = i * bins;
    for (let j = 1; j < bins - 1; j++) {
      const votesHere = votes[row + j];
      const rho = j - offset;
      if (votesHere < minimum || Math.abs(rho) < 10 ||
          votesHere < votes[row + j - 1] || votesHere < votes[row + j + 1]) continue;
      peaks.push({ cos, sin, rho, votes: votesHere });
    }
  }
  const selected = [];
  for (const peak of peaks.sort((a, b) => b.votes - a.votes)) {
    if (selected.some(line => {
      const dot = line.cos * peak.cos + line.sin * peak.sin;
      return Math.abs(dot) > .994 && Math.abs(line.rho - Math.sign(dot) * peak.rho) < 7;
    })) continue;
    selected.push(peak);
    if (selected.length === 24) break;
  }
  const pairs = [];
  for (const [i, first] of selected.entries()) {
    for (const second of selected.slice(i + 1)) {
      const dot = first.cos * second.cos + first.sin * second.sin;
      const facing = second.rho * Math.sign(dot);
      if (Math.abs(dot) < .92 || first.rho * facing >= 0 ||
          Math.abs(first.rho - facing) < height * .27) continue;
      pairs.push([first, second]);
    }
  }
  return pairs;
}

function intersection(a, b, width, height) {
  const det = a.cos * b.sin - b.cos * a.sin;
  if (Math.abs(det) < .73) return null;
  return {
    x: width / 2 + (a.rho * b.sin - b.rho * a.sin) / det,
    y: height / 2 + (a.cos * b.rho - b.cos * a.rho) / det
  };
}

function sideSupport(a, b, strengths, width) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  let found = 0;
  for (let i = 1; i < 19; i++) {
    const x = a.x + dx * i / 19;
    const y = a.y + dy * i / 19;
    for (let shift = -2; shift <= 2; shift++) {
      const sx = Math.round(x - dy / length * shift);
      const sy = Math.round(y + dx / length * shift);
      if (strengths[sy * width + sx] >= 105) {
        found++;
        break;
      }
    }
  }
  return found / 18;
}

export function detectCard(rgba, width, height) {
  const { strength, points } = edges(rgba, width, height);
  const pairs = findLines(points, width, height);
  let winner = null;
  let best = 0;
  for (const [i, [a, b]] of pairs.entries()) {
    for (const [c, d] of pairs.slice(i + 1)) {
      const quad = [intersection(a, c, width, height), intersection(b, c, width, height),
        intersection(b, d, width, height), intersection(a, d, width, height)];
      if (quad.some(p => !p || p.x < 4 || p.x > width - 4 || p.y < 4 || p.y > height - 4)) continue;
      const sides = quad.map((p, j) => Math.hypot(p.x - quad[(j + 1) % 4].x, p.y - quad[(j + 1) % 4].y));
      const across = (sides[0] + sides[2]) / 2;
      const down = (sides[1] + sides[3]) / 2;
      const aspect = Math.max(across, down) / Math.min(across, down);
      const area = Math.abs(quad.reduce((sum, p, j) => {
        const next = quad[(j + 1) % 4];
        return sum + p.x * next.y - next.x * p.y;
      }, 0)) / (2 * width * height);
      if (aspect < 1.2 || aspect > 2.55 || area < .19 || area > .88 ||
          Math.max(sides[0], sides[2]) / Math.min(sides[0], sides[2]) > 1.65 ||
          Math.max(sides[1], sides[3]) / Math.min(sides[1], sides[3]) > 1.65) continue;
      const support = quad.map((point, j) => sideSupport(point, quad[(j + 1) % 4], strength, width));
      const weakest = Math.min(...support);
      if (weakest < .62) continue;
      const score = support.reduce((sum, value) => sum + value, 0) + weakest + area * .8;
      if (score > best) {
        best = score;
        winner = quad.map(point => ({ x: point.x / width, y: point.y / height }));
      }
    }
  }
  return winner;
}

export function visibleVideo(video) {
  const ratio = Math.max(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const width = video.clientWidth / ratio;
  const height = video.clientHeight / ratio;
  return { x: (video.videoWidth - width) / 2, y: (video.videoHeight - height) / 2, width, height };
}

function nearby(a, b, limit = .045) {
  return a?.every(point => b.some(next => Math.hypot(next.x - point.x, next.y - point.y) < limit));
}

function polygonArea(corners) {
  return Math.abs(corners.reduce((sum, point, index) => {
    const next = corners[(index + 1) % corners.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0)) / 2;
}

// Photo quality inside a card crop: focus, exposure, glare and a small
// fingerprint used to tell the front and the back of a card apart.
export function assessCard(rgba, width, height) {
  const gray = new Float32Array(width * height);
  const histogram = new Uint32Array(256);
  let glare = 0;
  for (let i = 0; i < gray.length; i++) {
    const pixel = 4 * i;
    const value = .299 * rgba[pixel] + .587 * rgba[pixel + 1] + .114 * rgba[pixel + 2];
    gray[i] = value;
    histogram[Math.min(255, Math.round(value))]++;
    if (value >= 250) glare++;
  }
  const marginX = Math.round(width * .08);
  const marginY = Math.round(height * .08);
  let detail = 0;
  let count = 0;
  for (let y = marginY; y < height - marginY; y++) {
    for (let x = marginX; x < width - marginX; x++) {
      const i = y * width + x;
      detail += Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]);
      count++;
    }
  }
  const columns = 24;
  const rows = 16;
  const signature = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let sum = 0;
      let cells = 0;
      const x0 = Math.floor(column * width / columns);
      const x1 = Math.floor((column + 1) * width / columns);
      const y0 = Math.floor(row * height / rows);
      const y1 = Math.floor((row + 1) * height / rows);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          sum += gray[y * width + x];
          cells++;
        }
      }
      signature[row * columns + column] = cells ? sum / cells : 0;
    }
  }
  // Exposure follows the brightest printed content, so dark-coloured cards
  // with light text are not mistaken for a dark room.
  let brightness = 255;
  for (let level = 255, seen = 0; level >= 0; level--) {
    seen += histogram[level];
    if (seen >= gray.length * .02) {
      brightness = level;
      break;
    }
  }
  return {
    sharpness: count ? detail / count : 0,
    brightness,
    glare: glare / gray.length,
    signature
  };
}

// True when two fingerprints show the same printed side of a card.
export function sameSide(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const stats = values => {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    return { mean, spread };
  };
  const first = stats(a);
  const second = stats(b);
  if (first.spread < 4 || second.spread < 4) return Math.abs(first.mean - second.mean) < 18 && first.spread < 4 && second.spread < 4;
  const score = signature => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += (a[i] - first.mean) * (signature[i] - second.mean);
    return sum / (a.length * first.spread * second.spread);
  };
  // A card turned upside down still counts as the same side.
  return Math.max(score(b), score(b.slice().reverse())) > .72;
}

export function trackCard(video, overlay, onScan = () => {}) {
  const width = 224;
  const height = 162;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const detail = document.createElement('canvas');
  const detailCtx = detail.getContext('2d', { willReadFrequently: true });
  const polygon = overlay.querySelector('polygon');
  let last;
  let stable;
  let state = null;
  let peak = 0;
  let lastFrameSize;

  function measure(corners, frame) {
    const xs = corners.map(point => point.x);
    const ys = corners.map(point => point.y);
    const left = Math.max(0, Math.min(...xs));
    const top = Math.max(0, Math.min(...ys));
    const cropWidth = (Math.min(1, Math.max(...xs)) - left) * frame.width;
    const cropHeight = (Math.min(1, Math.max(...ys)) - top) * frame.height;
    if (cropWidth < 20 || cropHeight < 20) return null;
    detail.width = 360;
    detail.height = Math.max(40, Math.round(360 * cropHeight / cropWidth));
    detailCtx.drawImage(video, frame.x + left * frame.width, frame.y + top * frame.height, cropWidth, cropHeight,
      0, 0, detail.width, detail.height);
    return assessCard(detailCtx.getImageData(0, 0, detail.width, detail.height).data, detail.width, detail.height);
  }

  function show(candidate, still) {
    overlay.toggleAttribute('hidden', !candidate);
    stable = candidate;
    if (stable) polygon.setAttribute('points', stable.map(({ x, y }) => `${x * 224},${y * 162}`).join(' '));
    if (!stable) {
      // A new card (or the other side) starts a fresh focus benchmark.
      peak = 0;
      state = null;
      return onScan(null);
    }
    const frame = visibleVideo(video);
    const quality = measure(stable, frame);
    if (!quality) {
      state = null;
      return onScan(null);
    }
    peak = Math.max(quality.sharpness, peak * .96);
    state = { corners: stable, area: polygonArea(stable), still, peak, ...quality };
    onScan(state);
  }

  function scan() {
    if (document.hidden || video.paused || video.readyState < 2) {
      last = undefined;
      return show(null, false);
    }
    const frame = visibleVideo(video);
    lastFrameSize = [video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight].join(':');
    ctx.drawImage(video, frame.x, frame.y, frame.width, frame.height, 0, 0, width, height);
    const next = detectCard(ctx.getImageData(0, 0, width, height).data, width, height);
    const steady = next && nearby(last, next);
    show(steady ? next : null, Boolean(steady && nearby(last, next, .018)));
    last = next;
  }

  const timer = setInterval(scan, 180);
  const current = () => lastFrameSize === [video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight].join(':');
  return {
    corners: () => current() ? stable : null,
    state: () => current() ? state : null,
    reset: () => {
      peak = 0;
    },
    stop: () => clearInterval(timer)
  };
}
