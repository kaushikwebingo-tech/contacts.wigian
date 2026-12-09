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
  const { root, screen, back, edit, options } = context;
  const scan = options.scan ?? { side: 0, photos: [null, null] };
  let stream;
  let controller;
  let tracker;
  let previewUrl;
  let renderId = 0;
  let retaking = null;
  let active = true;

  function stopCamera() {
    tracker?.stop();
    tracker = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  }

  function clearFrame() {
    active = false;
    controller?.abort();
    stopCamera();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  }

  function render() {
    const version = ++renderId;
    const side = scan.side === 0 ? 'Front' : 'Back';
    const photo = retaking === scan.side ? null : scan.photos[scan.side];
    const url = photo ? URL.createObjectURL(photo.blob) : '';
    const backLabel = retaking !== null ? 'Cancel retake' : scan.side === 1 ? 'Back to front' :
      scan.draft ? 'Back to contact review' : 'Back to attendees';
    const upload = `<button id="choose-photo" class="icon-button capture-upload" type="button"
      aria-label="Upload card photo" title="Upload card photo">${icon('upload')}</button>`;
    screen('capture', `${topBar('Scan business card', backLabel, upload)}
    <main class="flow capture-flow">
      <div class="steps" aria-label="Capture progress">
        <button type="button" data-step="0" ${scan.side === 0 ? 'aria-current="step"' : ''}>
          <span class="step-mark" aria-hidden="true">${scan.photos[0] ? icon('check') : '1'}</span> Front
        </button>
        <button type="button" data-step="1" ${scan.side === 1 ? 'aria-current="step"' : ''} ${!scan.photos[0] ? 'disabled' : ''}>
          <span class="step-mark" aria-hidden="true">${scan.photos[1] ? icon('check') : '2'}</span> Back
        </button>
      </div>
      <h1>${photo ? `${side} captured` : `Capture the ${side.toLowerCase()}`}</h1>
      ${photo ? '' : '<p class="flow-hint" id="camera-hint">Place the card on a flat surface and fit it inside the frame.</p>'}
      <div class="capture-preview${photo ? ' capture-preview-ready' : ''}">
        <div class="camera-frame" id="camera-frame">
          ${photo ? `<img src="${esc(url)}" alt="${side} of the business card">` : `
            <video id="camera-video" autoplay playsinline muted hidden></video>
            <div class="camera-placeholder" id="camera-placeholder">${icon('scan')}</div>
            <div class="viewfinder" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <svg class="card-outline" viewBox="0 0 224 162" preserveAspectRatio="none" aria-hidden="true" hidden>
              <polygon vector-effect="non-scaling-stroke"></polygon>
            </svg>`}
        </div>
        ${photo ? `<button id="retake" type="button" class="button capture-retake"
          aria-label="Retake ${side.toLowerCase()}">${icon('retake')} Retake</button>` : ''}
      </div>
      <p id="capture-status" class="status" role="status" hidden></p>
      <div class="capture-actions">
        ${photo ? `<button id="capture-next" type="button" class="button primary full capture-primary">${scan.side === 0 ? 'Continue to back' : 'Read card'}</button>` : `
          <button id="camera" type="button" class="button primary full capture-primary">${icon('camera')} Open camera</button>
          ${scan.side === 1 && retaking === null ? '<button id="capture-next" type="button" class="text-button full">Skip blank back</button>' : ''}
          ${retaking !== null ? '<button class="text-button full" id="cancel-retake" type="button">Keep previous photo</button>' : ''}`}
      </div>
      <input id="native-camera" type="file" accept="image/*" capture="environment" hidden>
      <input id="photo-file" type="file" accept="image/*" hidden>
    </main>`, clearFrame);
    active = true;
    previewUrl = url;

    const present = () => active && version === renderId;
    const status = root.querySelector('#capture-status');
    const picker = root.querySelector('#choose-photo');
    const buttons = [picker, ...root.querySelectorAll('.capture-flow button')];
    let processing = false;
    const lock = (button, label) => {
      processing = true;
      const enabled = buttons.filter(item => !item.disabled);
      const done = button ? busy(button, label) : () => {};
      enabled.forEach(item => { item.disabled = true; });
      return () => {
        processing = false;
        done();
        enabled.forEach(item => { item.disabled = false; });
      };
    };

    async function readCard(button) {
      if (processing) return;
      pausePreview();
      const done = lock(button, 'Reading card…');
      controller = new AbortController();
      setStatus(status, 'Reading the card and arranging its details…', 'info');
      try {
        const { contact } = await api('extract', {
          method: 'POST',
          body: { front: scan.photos[0].data, back: scan.photos[1]?.data },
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
      setStatus(status, 'Preparing photo…', 'info');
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
      else if (scan.side === 1) {
        scan.side = 0;
        render();
      } else if (scan.draft) {
        clearFrame();
        edit(scan.draft);
      } else back();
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
    });

    const camera = root.querySelector('#camera');
    const video = root.querySelector('#camera-video');
    const placeholder = root.querySelector('#camera-placeholder');
    const hint = root.querySelector('#camera-hint');
    const native = root.querySelector('#native-camera');
    const photoInput = root.querySelector('#photo-file');
    let nativeOnly = !navigator.mediaDevices?.getUserMedia;
    let opening = false;

    function cameraLabel(text) {
      camera.innerHTML = `${icon('camera')} ${text}`;
    }

    function pausePreview() {
      if (!video) return;
      stopCamera();
      video.srcObject = null;
      video.hidden = true;
      placeholder.hidden = false;
      root.querySelector('.card-outline').setAttribute('hidden', '');
      hint.textContent = 'Place the card on a flat surface and fit it inside the frame.';
      if (!opening) cameraLabel(nativeOnly ? 'Use phone camera' : 'Open camera');
    }

    async function openCamera() {
      if (opening || processing) return;
      if (nativeOnly) {
        cameraLabel('Use phone camera');
        setStatus(status, 'Use your phone camera or upload a photo.', 'info');
        return;
      }
      opening = true;
      const done = busy(camera, 'Opening camera…');
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        });
        if (!present() || processing) {
          acquired.getTracks().forEach(track => track.stop());
          return;
        }
        stream = acquired;
        acquired.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (!present() || stream !== acquired) return;
          pausePreview();
          setStatus(status, 'The camera stopped. Open it again or upload a photo.', 'info');
        }, { once: true });
        video.muted = true;
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        if (!present() || stream !== acquired) return;
        placeholder.hidden = true;
        hint.textContent = 'Fit the card inside the guide. You can take a photo at any time.';
        tracker = trackCard(video, root.querySelector('.card-outline'), hint);
        setStatus(status, '');
      } catch (error) {
        if (!present() || processing) return;
        nativeOnly = true;
        pausePreview();
        setStatus(status, error.name === 'NotAllowedError'
          ? 'Camera access is blocked. Allow it in your browser settings or upload a photo.'
          : 'Camera preview is unavailable. Use your phone camera or upload a photo.', 'info');
      } finally {
        opening = false;
        done();
        if (present()) cameraLabel(stream ? 'Take photo' : nativeOnly ? 'Use phone camera' : 'Open camera');
      }
    }

    picker.addEventListener('click', () => photoInput.click());
    [native, photoInput].forEach(input => input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) savePhoto(() => prepareFile(file), input === native ? camera : null);
    }));

    camera?.addEventListener('click', () => {
      if (processing || opening) return;
      if (stream) return savePhoto(() => captureFrame(video, tracker?.corners()), camera);
      if (nativeOnly) return native.click();
      openCamera();
    });
    if (camera) openCamera();
  }

  render();
}
