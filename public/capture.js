import { sameSide, trackCard, visibleVideo } from './card-outline.js';
import * as queue from './queue.js';
import { base64, busy, esc, icon, setStatus, topBar } from './ui.js';

const sideName = side => side ? 'back' : 'front';
const AUTO_KEY = 'webingo:auto-capture';
const HOLD_SCANS = 4;
const MIN_SHARPNESS = 6;

function autoPreference() {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}

async function compress(source, width, height, x = 0, y = 0) {
  const scale = Math.min(1, 2000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  const encode = quality => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  let blob = await encode(.86);
  if (blob?.size > 1_000_000) blob = await encode(.68);
  canvas.width = canvas.height = 1;
  if (!blob?.size || blob.size > 1_000_000) throw new Error('Couldn’t prepare this photo. Try a different image.');
  return { blob, data: await base64(blob) };
}

function captureFrame(video, corners) {
  const frame = visibleVideo(video);
  if (!corners) return compress(video, frame.width, frame.height, frame.x, frame.y);

  const xs = corners.map(point => point.x);
  const ys = corners.map(point => point.y);
  const left = Math.max(0, Math.min(...xs) - .035);
  const right = Math.min(1, Math.max(...xs) + .035);
  const top = Math.max(0, Math.min(...ys) - .035);
  const bottom = Math.min(1, Math.max(...ys) + .035);
  return compress(video, (right - left) * frame.width, (bottom - top) * frame.height,
    frame.x + left * frame.width, frame.y + top * frame.height);
}

async function prepareFile(file) {
  if (file.size > 24_000_000) throw new Error('Choose an image under 24 MB or take a new photo.');
  if ('createImageBitmap' in window) {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image', resizeQuality: 'high'
    }).catch(() => null);
    if (bitmap) {
      try {
        return await compress(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await compress(image, image.naturalWidth, image.naturalHeight);
  } catch {
    throw new Error('This photo could not be opened. Try the camera or choose a JPEG image.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function open(context) {
  const { root, screen, back, review, staff, options } = context;
  const photos = [null, null];

  function leaveCapture() {
    if (options.replaceId) review(options.replaceId);
    else back();
  }

  // Live camera that stays open while the user flips between both sides.
  function camera(startSide = 0, retaking = false) {
    let side = startSide;
    let active = true;
    let stream;
    let tracker;
    let processing = false;
    let opening = false;
    let torchOn = false;
    let nativeOnly = !navigator.mediaDevices?.getUserMedia;
    let thumbUrl = '';
    let flipTimer;
    let auto = autoPreference();
    let hold = 0;
    let readyAt = 0;
    let blankSince = 0;

    function stopCamera() {
      tracker?.stop();
      tracker = null;
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
    }

    screen('capture', `<main class="camera-screen capture-flow">
      <header class="camera-top">
        <button class="camera-round" id="screen-back" type="button" aria-label="${retaking ? 'Cancel retake' : 'Back'}">${icon('back')}</button>
        <p class="side-badge" aria-live="polite"><span class="side-card" aria-hidden="true"></span><span id="side-name"></span></p>
        <div class="camera-top-end"><button class="camera-round" id="torch" type="button" aria-label="Turn on flash" aria-pressed="false" hidden>${icon('flash')}</button></div>
      </header>
      <h1 class="visually-hidden" id="camera-title"></h1>
      <div class="camera-stage">
        <div class="flip-wrap">
          <div class="camera-frame camera-live" id="camera-frame">
            <video id="camera-video" autoplay playsinline muted hidden></video>
            <div class="camera-placeholder" id="camera-placeholder">${icon('camera')}</div>
            <div class="viewfinder" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <svg class="card-outline" viewBox="0 0 224 162" preserveAspectRatio="none" aria-hidden="true" hidden>
              <polygon vector-effect="non-scaling-stroke"></polygon>
            </svg>
            <button class="auto-toggle" id="auto-toggle" type="button" aria-label="Auto capture" aria-pressed="${auto}" hidden><span aria-hidden="true"></span>Auto</button>
            <span class="camera-flash" aria-hidden="true"></span>
          </div>
          <div class="flip-card" id="flip-card" aria-hidden="true"><div class="flip-inner">
            <div class="flip-face flip-face-front"></div>
            <div class="flip-face flip-face-back"><span class="flip-glyph"></span><strong id="flip-text"></strong></div>
          </div></div>
        </div>
        <p class="camera-hint" id="camera-hint"></p>
        <button id="front-only" class="camera-pill" type="button" hidden>No back side · Continue ${icon('chevron')}</button>
        <p id="capture-status" class="status camera-status" role="status" hidden></p>
      </div>
      <footer class="camera-controls">
        <button class="camera-round camera-upload" id="choose-photo" type="button" aria-label="Upload card photo">${icon('photo')}</button>
        <button class="shutter" id="camera" type="button" aria-label="Opening camera"><svg class="shutter-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="47" pathLength="100"></circle></svg><span aria-hidden="true"></span></button>
        <div class="camera-aside">
          <button class="flip-button" id="flip-side" type="button" ${retaking ? 'hidden' : ''}></button>
          <button class="flip-remove" id="flip-remove" type="button" hidden>${icon('close')}</button>
        </div>
      </footer>
      <input id="native-camera" type="file" accept="image/*" capture="environment" hidden>
      <input id="photo-file" type="file" accept="image/*" hidden>
    </main>`, () => {
      active = false;
      clearTimeout(flipTimer);
      stopCamera();
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    });

    const status = root.querySelector('#capture-status');
    const shutter = root.querySelector('#camera');
    const video = root.querySelector('#camera-video');
    const frame = root.querySelector('#camera-frame');
    const placeholder = root.querySelector('#camera-placeholder');
    const hint = root.querySelector('#camera-hint');
    const native = root.querySelector('#native-camera');
    const photoInput = root.querySelector('#photo-file');
    const torch = root.querySelector('#torch');
    const flip = root.querySelector('#flip-side');
    const flipRemove = root.querySelector('#flip-remove');
    const frontOnly = root.querySelector('#front-only');
    const outline = root.querySelector('.card-outline');
    const autoToggle = root.querySelector('#auto-toggle');

    function guide() {
      return side ? 'Turn the card over and fit the back inside the frame.' : 'Fit the front of the card inside the frame.';
    }

    function updateSide(animate) {
      const other = 1 - side;
      root.querySelector('#side-name').textContent = side ? 'Back side' : 'Front side';
      root.querySelector('#camera-title').textContent = `Capture the ${sideName(side)}`;
      root.querySelector('.side-badge').classList.toggle('is-back', side === 1);
      hint.textContent = guide();
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
      thumbUrl = photos[other] ? URL.createObjectURL(photos[other].blob) : '';
      flip.innerHTML = thumbUrl ? `<img src="${esc(thumbUrl)}" alt="">` : icon('flip');
      flip.classList.toggle('has-photo', Boolean(thumbUrl));
      flip.setAttribute('aria-label', `Switch to the ${sideName(other)} side${photos[other] ? ' (captured)' : ''}`);
      flipRemove.hidden = retaking || !thumbUrl;
      flipRemove.setAttribute('aria-label', `Remove the ${sideName(other)} photo and take it again`);
      frontOnly.hidden = retaking || side !== 1 || !photos[0];
      setStatus(status, '');
      setHold(0);
      tracker?.reset();
      blankSince = 0;
      readyAt = Date.now() + (animate ? 1600 : 700);
      if (!animate) return;
      playFlip();
      navigator.vibrate?.([10, 60, 10]);
    }

    // Turn the whole frame over 180°: the current view on the front face,
    // the next side's prompt on the back face, then the live camera returns.
    function playFlip() {
      const card = root.querySelector('#flip-card');
      const face = card.querySelector('.flip-face-front');
      face.replaceChildren();
      if (stream && video.videoWidth) {
        const view = visibleVideo(video);
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = Math.round(480 * view.height / view.width);
        canvas.getContext('2d').drawImage(video, view.x, view.y, view.width, view.height, 0, 0, canvas.width, canvas.height);
        face.append(canvas);
      } else if (thumbUrl) {
        const image = new Image();
        image.alt = '';
        image.src = thumbUrl;
        face.append(image);
      } else {
        face.innerHTML = icon('camera');
      }
      card.querySelector('#flip-text').textContent = side ? 'Now the back' : 'Now the front';
      card.querySelector('.flip-glyph').classList.toggle('is-back', side === 1);
      clearTimeout(flipTimer);
      frame.classList.remove('is-flipping');
      card.classList.remove('is-playing');
      void card.offsetWidth;
      frame.classList.add('is-flipping');
      card.classList.add('is-playing');
      flipTimer = setTimeout(() => {
        frame.classList.remove('is-flipping');
        card.classList.remove('is-playing');
        face.replaceChildren();
      }, 1700);
    }

    function setHint(text) {
      if (hint.textContent !== text) hint.textContent = text;
    }

    function setHold(value) {
      hold = value;
      shutter.style.setProperty('--hold', String(Math.min(1, value / HOLD_SCANS)));
      shutter.classList.toggle('is-holding', value > 0);
    }

    // Decide whether the current frame is good enough to read every detail.
    function judge(state) {
      if (!state) return { text: guide() };
      if (state.area < .3) return { text: 'Move a little closer so the card fills the frame.' };
      if (!state.still) return { text: 'Hold steady…' };
      if (state.brightness < 70) {
        return { text: torch.hidden ? 'Too dark. Move to better light.' : 'Too dark. Turn on the flash or move to better light.' };
      }
      if (state.glare > .1) return { text: 'Glare on the card. Tilt it slightly.' };
      if (state.sharpness < MIN_SHARPNESS) return { text: 'Focusing…', blank: state.peak < MIN_SHARPNESS };
      if (state.sharpness < state.peak * .7) return { text: 'Focusing…' };
      if (sameSide(photos[1 - side]?.signature, state.signature)) {
        return { text: side ? 'That’s the front again. Turn the card over.' : 'That’s the back. Turn the card to the front.' };
      }
      return { good: true, text: auto ? 'Perfect. Hold still…' : 'Sharp and clear. Take the photo.' };
    }

    function onScan(state) {
      if (!active || processing || !stream) return;
      const now = Date.now();
      if (now < readyAt) {
        outline.classList.remove('is-good');
        return setHold(0);
      }
      const verdict = judge(state);
      blankSince = verdict.blank && side === 1 ? blankSince || now : 0;
      setHint(blankSince && now - blankSince > 2500 && !retaking
        ? 'This side looks blank. Tap “No back side” to skip it.' : verdict.text);
      outline.classList.toggle('is-good', Boolean(verdict.good));
      if (!verdict.good || !auto) return setHold(0);
      setHold(hold + 1);
      if (hold >= HOLD_SCANS) shoot();
    }

    function shoot() {
      setHold(0);
      const flash = root.querySelector('.camera-flash');
      flash.classList.remove('is-on');
      void flash.offsetWidth;
      flash.classList.add('is-on');
      navigator.vibrate?.(15);
      const signature = tracker?.state()?.signature ?? null;
      const corners = tracker?.corners();
      return savePhoto(async () => ({ ...await captureFrame(video, corners), signature }));
    }

    function cameraLabel(text) {
      shutter.setAttribute('aria-label', text);
    }

    function setupTorch(track) {
      if (!track?.getCapabilities?.()?.torch) return;
      torch.hidden = false;
      torch.onclick = async () => {
        try {
          await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
          torchOn = !torchOn;
          torch.setAttribute('aria-pressed', String(torchOn));
          torch.setAttribute('aria-label', torchOn ? 'Turn off flash' : 'Turn on flash');
        } catch {
          torch.hidden = true;
        }
      };
    }

    function pausePreview() {
      stopCamera();
      video.srcObject = null;
      video.hidden = true;
      placeholder.hidden = false;
      outline.setAttribute('hidden', '');
      outline.classList.remove('is-good');
      autoToggle.hidden = true;
      setHold(0);
      torch.hidden = true;
      torchOn = false;
      hint.textContent = guide();
      if (!opening) cameraLabel(nativeOnly ? 'Use phone camera' : 'Open camera');
    }

    async function openCamera() {
      if (opening || processing) return;
      if (nativeOnly) {
        cameraLabel('Use phone camera');
        setStatus(status, 'Tap the shutter to use your phone camera, or upload a photo.', 'info');
        return;
      }
      opening = true;
      shutter.classList.add('is-busy');
      cameraLabel('Opening camera');
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }
        });
        if (!active) {
          acquired.getTracks().forEach(track => track.stop());
          return;
        }
        stream = acquired;
        acquired.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (!active || stream !== acquired) return;
          pausePreview();
          setStatus(status, 'The camera stopped. Tap the shutter to open it again, or upload a photo.', 'info');
        }, { once: true });
        video.muted = true;
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        if (!active || stream !== acquired) return;
        placeholder.hidden = true;
        const track = acquired.getVideoTracks()[0];
        setupTorch(track);
        if (track?.getCapabilities?.()?.focusMode?.includes('continuous')) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }
        autoToggle.hidden = false;
        readyAt = Date.now() + 700;
        tracker = trackCard(video, outline, onScan);
        hint.textContent = guide();
        setStatus(status, '');
      } catch (error) {
        if (!active) return;
        nativeOnly = true;
        pausePreview();
        setStatus(status, error.name === 'NotAllowedError'
          ? 'Camera access is blocked. Allow it in your browser settings, or upload a photo.'
          : 'Camera preview is unavailable. Tap the shutter to use your phone camera, or upload a photo.', 'info');
      } finally {
        opening = false;
        shutter.classList.remove('is-busy');
        if (active) cameraLabel(stream ? `Take ${sideName(side)} photo` : nativeOnly ? 'Use phone camera' : 'Open camera');
      }
    }

    async function savePhoto(getPhoto) {
      if (processing) return;
      processing = true;
      shutter.classList.add('is-busy');
      setHold(0);
      try {
        const prepared = await getPhoto();
        if (!active) return;
        photos[side] = prepared;
        if (retaking || (photos[0] && photos[1])) return summary();
        side = photos[0] ? 1 : 0;
        updateSide(true);
        if (stream) cameraLabel(`Take ${sideName(side)} photo`);
      } catch (error) {
        if (active) setStatus(status, error.message);
      } finally {
        processing = false;
        shutter.classList.remove('is-busy');
      }
    }

    root.querySelector('#screen-back').addEventListener('click', () => {
      if (retaking || photos[0] || photos[1]) summary();
      else leaveCapture();
    });
    flip.addEventListener('click', () => {
      if (processing) return;
      side = 1 - side;
      updateSide(true);
      if (stream) cameraLabel(`Take ${sideName(side)} photo`);
    });
    flipRemove.addEventListener('click', () => {
      if (processing) return;
      photos[1 - side] = null;
      side = 1 - side;
      updateSide(true);
      if (stream) cameraLabel(`Take ${sideName(side)} photo`);
    });
    frontOnly.addEventListener('click', summary);
    autoToggle.addEventListener('click', () => {
      auto = !auto;
      autoToggle.setAttribute('aria-pressed', String(auto));
      setHold(0);
      try {
        localStorage.setItem(AUTO_KEY, auto ? '1' : '0');
      } catch {}
      const message = auto ? 'Auto capture on. Hold the card steady and it takes the photo.' : 'Auto capture off. Tap the shutter to take the photo.';
      setStatus(status, message, 'info');
      setTimeout(() => {
        if (active && status.textContent === message) setStatus(status, '');
      }, 2600);
    });
    root.querySelector('#choose-photo').addEventListener('click', () => photoInput.click());
    [native, photoInput].forEach(input => input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) savePhoto(() => prepareFile(file));
    }));
    shutter.addEventListener('click', () => {
      if (processing || opening) return;
      if (stream) return shoot();
      if (nativeOnly) return native.click();
      openCamera();
    });
    updateSide(false);
    openCamera();
  }

  // Both sides side by side, then read now or keep for later.
  function summary() {
    const urls = photos.map(photo => photo ? URL.createObjectURL(photo.blob) : '');
    const ready = Boolean(photos[0]);
    screen('capture', `${topBar('Scan business card', options.replaceId ? 'Back to card' : 'Back to attendees')}
    <main class="flow capture-flow capture-summary">
      <h1>${ready ? 'Card captured' : 'Add the front side'}</h1>
      <p class="flow-hint">${ready ? 'Tap a side to retake it.' : 'The front of the card is needed to read it.'}</p>
      <div class="photo-pair">
        ${[0, 1].map(index => photos[index] ? `<button type="button" class="side-tile" data-retake="${index}" aria-label="Retake ${sideName(index)}">
            <img src="${esc(urls[index])}" alt="${index ? 'Back' : 'Front'} of the business card">
            <span class="side-label">${icon('check')} ${index ? 'Back' : 'Front'}</span>
            <span class="side-retake" aria-hidden="true">${icon('retake')}</span>
          </button>` : `<button type="button" class="side-tile side-empty" data-retake="${index}">
            ${icon('plus')}<span>Add ${sideName(index)} side</span>${index ? '<small>Optional</small>' : ''}
          </button>`).join('')}
      </div>
      <p id="capture-status" class="status" role="status" hidden></p>
      <div class="capture-actions">
        <button id="read-now" type="button" class="button primary full capture-primary" ${ready ? '' : 'disabled'}>${icon('scan')} Read card now</button>
        <button id="save-later" type="button" class="button secondary full" ${ready ? '' : 'disabled'}>${icon('check')} Save for later</button>
        <p class="capture-note">Busy? <strong>Save for later</strong> keeps the card on this phone and reads it in the background.</p>
      </div>
    </main>`, () => urls.forEach(url => url && URL.revokeObjectURL(url)));

    let active = true;
    let saving = false;
    const status = root.querySelector('#capture-status');
    root.querySelector('#screen-back').addEventListener('click', () => {
      active = false;
      leaveCapture();
    });
    root.querySelectorAll('[data-retake]').forEach(button => button.addEventListener('click', () => {
      if (saving) return;
      const index = Number(button.dataset.retake);
      camera(index, Boolean(photos[index]) || index === 1);
    }));

    // Every capture is stored on the phone first, then read by Gemini.
    async function keep(button, later) {
      if (saving || !photos[0]) return;
      saving = true;
      const others = [...root.querySelectorAll('.capture-summary button')].filter(item => item !== button);
      others.forEach(item => { item.disabled = true; });
      const done = busy(button, 'Saving card…');
      try {
        const item = await queue.add(staff.id, photos, options.replaceId);
        if (!active) return;
        if (later) {
          queue.extract(item.id);
          back(navigator.onLine ? 'Card saved on this phone. Reading it in the background.'
            : 'Card saved on this phone. It will be read when you are back online.');
        } else review(item.id);
      } catch {
        if (active) setStatus(status, 'Couldn’t keep this card on the phone. Try again.');
      } finally {
        saving = false;
        done();
        others.forEach(item => { item.disabled = false; });
      }
    }
    root.querySelector('#read-now').addEventListener('click', event => keep(event.currentTarget, false));
    root.querySelector('#save-later').addEventListener('click', event => keep(event.currentTarget, true));
  }

  camera();
}
