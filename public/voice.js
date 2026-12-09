import { icon, setStatus } from './ui.js';

const MAX_SECONDS = 60;
const MAX_BYTES = 2_800_000;
const time = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function mount(root, { voice, change, autoStart }) {
  let blob = voice;
  let url;
  let stream;
  let recorder;
  let timer;
  let alive = true;
  let pending = false;
  let finalizing = false;
  let recordedAt = 0;
  const recording = () => recorder?.state === 'recording';

  function render() {
    if (url) URL.revokeObjectURL(url);
    url = blob ? URL.createObjectURL(blob) : '';
    root.innerHTML = `
      ${blob ? `<div class="voice-playback"><audio controls preload="metadata" src="${url}"></audio></div>` : ''}
      <div class="voice-actions">
        <button type="button" class="button secondary full" id="record-voice" ${pending ? 'disabled' : ''}>
          ${icon(recording() ? 'stop' : 'mic')} ${pending ? 'Opening microphone…' : recording() ? 'Stop recording' : blob ? 'Record again' : 'Record voice note'}
        </button>
        ${blob && !recording() && !pending ? `<button class="icon-button" type="button" id="remove-voice" aria-label="Remove voice note">${icon('close')}</button>` : ''}
      </div>
      <p id="recording-time" class="recording-time" ${recording() ? '' : 'hidden'}>Recording · <span>0:00</span> / 1:00</p>
      <p id="voice-status" class="status" role="status" hidden></p>`;
    root.querySelector('#record-voice').addEventListener('click', () => recording() ? finish() : start());
    root.querySelector('#remove-voice')?.addEventListener('click', () => {
      blob = null;
      change(null, false);
      render();
      root.querySelector('#record-voice').focus();
    });
  }

  function stopStream() {
    clearInterval(timer);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  }

  function finish() {
    if (!recording()) return;
    finalizing = true;
    clearInterval(timer);
    root.querySelector('#record-voice').disabled = true;
    recorder.stop();
  }

  async function start() {
    if (pending || finalizing || recording()) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setStatus(root.querySelector('#voice-status'), 'Voice recording needs a supported mobile browser over HTTPS. You can type a remark.');
      return;
    }
    pending = true;
    change(blob, true);
    render();
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive) return acquired.getTracks().forEach(track => track.stop());
      stream = acquired;
      const preferred = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred, audioBitsPerSecond: 32_000 } : undefined);
      const chunks = [];
      let total = 0;
      let failed = false;
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) {
          total += event.data.size;
          if (total <= MAX_BYTES) chunks.push(event.data);
          else finish();
        }
      });
      recorder.addEventListener('error', () => { failed = true; });
      recorder.addEventListener('stop', () => {
        stopStream();
        finalizing = false;
        if (!alive) return;
        if (!failed && total <= MAX_BYTES && chunks.length) {
          blob = new Blob(chunks, { type: recorder.mimeType || chunks[0].type });
        }
        change(blob, false);
        render();
        if (failed || total > MAX_BYTES || !chunks.length) {
          setStatus(root.querySelector('#voice-status'), 'Couldn’t use this recording. Try a shorter voice note.');
        }
      });
      recorder.start(250);
      pending = false;
      recordedAt = Date.now();
      render();
      timer = setInterval(() => {
        const seconds = Math.floor((Date.now() - recordedAt) / 1000);
        if (seconds >= MAX_SECONDS) finish();
        else root.querySelector('#recording-time span').textContent = time(seconds);
      }, 250);
    } catch {
      stopStream();
      if (!alive) return;
      pending = false;
      change(blob, false);
      render();
      setStatus(root.querySelector('#voice-status'), 'Microphone unavailable. Allow access in your browser or type a note.');
    }
  }

  render();
  if (autoStart) start();
  return () => {
    alive = false;
    if (recording()) recorder.stop();
    stopStream();
    if (url) URL.revokeObjectURL(url);
  };
}
