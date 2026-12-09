import { trackCard, visibleVideo } from './card-outline.js';
import { api, base64, busy, esc, icon, setStatus, topBar } from './ui.js';

async function compress(source, width, height, x = 0, y = 0) {
  const scale = Math.min(1, 1700 / Math.max(width, height));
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

function captureFrame(video, guide, corners) {
  const frame = visibleVideo(video);
  let left, right, top, bottom;
  if (corners) {
    const xs = corners.map(point => point.x);
    const ys = corners.map(point => point.y);
    left = Math.max(0, Math.min(...xs) - .035);
    right = Math.min(1, Math.max(...xs) + .035);
    top = Math.max(0, Math.min(...ys) - .035);
    bottom = Math.min(1, Math.max(...ys) + .035);
  } else {
    const preview = video.getBoundingClientRect();
    const crop = guide.getBoundingClientRect();
    left = (crop.left - preview.left) / preview.width;
    right = (crop.right - preview.left) / preview.width;
    top = (crop.top - preview.top) / preview.height;
    bottom = (crop.bottom - preview.top) / preview.height;
  }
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
  const { root, screen, back, edit, options, config } = context;
  const scan = options.scan ?? { side: 0, photos: [null, null] };
  let stream;
  let controller;
  let tracker;
  let previewUrl;
  let renderId = 0;
  let retaking = null;
  let active = true;

  function clearFrame() {
    active = false;
    controller?.abort();
    tracker?.stop();
    tracker = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  function render() {
    const version = ++renderId;
    const side = scan.side === 0 ? 'Front' : 'Back';
    const photo = retaking === scan.side ? null : scan.photos[scan.side];
    const url = photo ? URL.createObjectURL(photo.blob) : '';
    screen('capture', `${topBar('Scan business card', 'Back to attendees')}
    <main class="flow">
      <div class="steps" aria-label="Capture progress">
        <button type="button" data-step="0" ${scan.side === 0 ? 'aria-current="step"' : ''}>
          ${scan.photos[0] ? icon('check') : '<span>1</span>'} Front
        </button>
        <button type="button" data-step="1" ${scan.side === 1 ? 'aria-current="step"' : ''} ${!scan.photos[0] ? 'disabled' : ''}>
          ${scan.photos[1] ? icon('check') : '<span>2</span>'} Back
        </button>
      </div>
      <h1>${photo ? `${side} captured` : `Capture the ${side.toLowerCase()}`}</h1>
      <p class="flow-hint" id="camera-hint">${photo ? 'Check that the text is sharp and the entire card is visible.' : 'Place the card on a flat surface and fit it inside the frame.'}</p>
      <div class="camera-frame" id="camera-frame">
        ${photo ? `<img src="${esc(url)}" alt="${side} of the business card">` : `
          <video id="camera-video" playsinline muted hidden></video>
          <div class="camera-placeholder" id="camera-placeholder">${icon('scan')}</div>
          <div class="viewfinder" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <svg class="card-outline" viewBox="0 0 224 162" preserveAspectRatio="none" aria-hidden="true" hidden>
            <polygon vector-effect="non-scaling-stroke"></polygon>
          </svg>`}
      </div>
      <p id="capture-status" class="status" role="status" hidden></p>
      <div class="capture-actions">
        ${photo ? `<button id="capture-next" type="button" class="button primary full">${scan.side === 0 ? 'Continue to back' : 'Read card'}</button>
          <button id="retake" type="button" class="button secondary full">${icon('camera')} Retake ${side.toLowerCase()}</button>` : `
          <button id="camera" type="button" class="button primary full">${icon('camera')} Open camera</button>
          <button id="choose-photo" class="button secondary full" type="button">${icon('photo')} Choose a photo</button>
          ${scan.side === 1 && retaking === null ? '<button id="capture-next" type="button" class="text-button full">Skip blank back</button>' : ''}`}
        <input id="native-camera" type="file" accept="image/*" capture="environment" hidden>
        <input id="photo-file" type="file" accept="image/*" hidden>
      </div>
      <div class="capture-alternatives">
        ${retaking !== null ? '<button class="text-button" id="cancel-retake" type="button">Keep previous photo</button>' : ''}
        <button class="text-button" id="manual" type="button">${scan.draft ? 'Return to preview' : 'Enter details manually'}</button>
        ${config.demo && scan.side === 0 && !photo && retaking === null ? '<button class="text-button" id="sample" type="button">Use sample card</button>' : ''}
      </div>
    </main>`, clearFrame);
    active = true;
    previewUrl = url;

    const present = () => active && version === renderId;
    const status = root.querySelector('#capture-status');
    const actions = root.querySelector('.capture-actions');
    const buttons = [...actions.querySelectorAll('button'), ...root.querySelectorAll('.steps button:not(:disabled)'),
      ...root.querySelectorAll('.capture-alternatives button')];
    let processing = false;
    const lock = (button, label) => {
      processing = true;
      const enabled = buttons.filter(item => !item.disabled);
      const done = busy(button, label);
      enabled.forEach(item => { item.disabled = true; });
      return () => {
        processing = false;
        done();
        enabled.forEach(item => { item.disabled = false; });
      };
    };

    async function readCard(button, sample = false) {
      const done = lock(button, 'Reading card…');
      controller = new AbortController();
      setStatus(status, 'Reading the card and arranging its details…', 'info');
      try {
        const { contact } = await api('extract', {
          method: 'POST',
          body: sample ? { sample: true } : { front: scan.photos[0].data, back: scan.photos[1]?.data },
          signal: controller.signal
        });
        if (present()) {
          if (scan.draft?.contact?.remark) contact.remark = scan.draft.contact.remark;
          edit({ contact, scan, voice: scan.draft?.voice });
        }
      } catch (error) {
        if (present() && error.name !== 'AbortError') setStatus(status, error.message);
      } finally {
        done();
      }
    }

    async function savePhoto(getPhoto, button) {
      if (processing) return;
      const done = lock(button, 'Preparing photo…');
      try {
        const prepared = await getPhoto();
        if (!present()) return;
        scan.photos[scan.side] = prepared;
        retaking = null;
        render();
      } catch (error) {
        if (present()) setStatus(status, error.message);
      } finally {
        done();
      }
    }

    function cancelRetake() {
      retaking = null;
      render();
    }
    root.querySelector('#cancel-retake')?.addEventListener('click', cancelRetake);
    root.querySelector('#screen-back').addEventListener('click', () => {
      if (retaking !== null) cancelRetake();
      else if (scan.draft) edit(scan.draft);
      else back();
    });
    root.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => {
      retaking = null;
      scan.side = Number(button.dataset.step);
      render();
    }));
    root.querySelector('#capture-next')?.addEventListener('click', event => {
      if (scan.side === 0) {
        scan.side = 1;
        render();
      } else readCard(event.currentTarget);
    });
    root.querySelector('#retake')?.addEventListener('click', () => {
      retaking = scan.side;
      render();
      root.querySelector('#camera').focus();
    });

    const camera = root.querySelector('#camera');
    const native = root.querySelector('#native-camera');
    const photoInput = root.querySelector('#photo-file');
    const picker = root.querySelector('#choose-photo');
    let nativeOnly = !navigator.mediaDevices?.getUserMedia;
    picker?.addEventListener('click', () => photoInput.click());
    [native, photoInput].forEach(input => input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) savePhoto(() => prepareFile(file), input === native ? camera : picker);
    }));

    camera?.addEventListener('click', async () => {
      const video = root.querySelector('#camera-video');
      if (stream) {
        return savePhoto(() => captureFrame(video, root.querySelector('.viewfinder'), tracker?.corners()), camera);
      }
      if (nativeOnly) return native.click();
      const done = lock(camera, 'Opening camera…');
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        });
        if (!present()) return acquired.getTracks().forEach(track => track.stop());
        stream = acquired;
        video.srcObject = stream;
        await video.play();
        if (!present()) return;
        video.hidden = false;
        root.querySelector('#camera-placeholder').hidden = true;
        const hint = root.querySelector('#camera-hint');
        hint.textContent = 'Fit the card inside the guide. You can take a photo at any time.';
        tracker = trackCard(video, root.querySelector('.card-outline'), hint);
        setStatus(status, '');
      } catch {
        if (!present()) return;
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
        nativeOnly = true;
        setStatus(status, 'Tap Use phone camera or choose an existing photo.', 'info');
      } finally {
        done();
        if (present() && stream) camera.innerHTML = `${icon('camera')} Take photo`;
        else if (present() && nativeOnly) camera.innerHTML = `${icon('camera')} Use phone camera`;
      }
    });

    root.querySelector('#sample')?.addEventListener('click', event => readCard(event.currentTarget, true));
    root.querySelector('#manual').addEventListener('click', () => edit(scan.draft ?? { scan, contact: {} }));
  }

  render();
}
