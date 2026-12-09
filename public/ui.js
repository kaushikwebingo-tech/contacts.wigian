const paths = {
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-2-11a4 4 0 0 1 0 8"/><circle cx="9" cy="8" r="4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m14 6-6 6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  camera: '<path d="M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="3"/>',
  photo: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',
  retake: '<path d="M3 11a9 9 0 1 1 2.5 7.2M3 5v6h6"/>',
  upload: '<path d="M12 15V3m-4 4 4-4 4 4M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  call: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 18.5 18.5 0 0 1-8-2.8 18.2 18.2 0 0 1-5.6-5.6 18.5 18.5 0 0 1-2.8-8A2 2 0 0 1 5.4 3h3a2 2 0 0 1 2 1.7l.6 3a2 2 0 0 1-.5 2.1l-1.2 1.3a14 14 0 0 0 4.7 4.7l1.3-1.2a2 2 0 0 1 2.1-.5l3 .6a2 2 0 0 1 1.6 2.2Z"/>',
  whatsapp: '<path d="M20.5 11.7a8.6 8.6 0 0 1-12.8 7.5L4 20l.9-3.5a8.7 8.7 0 1 1 15.6-4.8Z"/><path d="m8.5 8.3 1 .1 1 2-1 .8c.6 1.3 1.6 2.3 3.1 2.9l.8-1 2 .9v.8c-.2 1-1.5 1.3-2.9.9-2.5-.7-4.6-2.8-5.3-5.2-.3-1.2.2-2.2 1.3-2.2Z"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1m-7 8v4m-4 0h8"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11s-8-6-8-11a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  link: '<path d="m10 13 4-4m-6 7-2 2a3.5 3.5 0 1 1-5-5l5-5a3.5 3.5 0 0 1 5 0m2 0 2-2a3.5 3.5 0 1 1 5 5l-5 5a3.5 3.5 0 0 1-5 0" transform="translate(1 0)"/>',
  note: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4"/>',
  flip: '<path d="M4 10a8 8 0 0 1 14-4.5L20 8M20 3v5h-5M20 14a8 8 0 0 1-14 4.5L4 16M4 21v-5h5"/>',
  flash: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  trash: '<path d="M4 6.5h16M9.5 6.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7M6 6.5l.9 12.6A2 2 0 0 0 8.9 21h6.2a2 2 0 0 0 2-1.9L18 6.5M10 10.5v6.5M14 10.5v6.5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>'
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function initials(name) {
  return String(name ?? '').trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
}

export const brand = '<div class="brand"><img src="/webingo-logo.png" alt="Webingo" width="447" height="447"></div>';
export const artwork = `<div class="card-art" aria-hidden="true">
  <div class="art-grid"></div>
  <div class="art-card art-card-back"></div>
  <div class="art-card art-card-front">
    <i class="art-logo"></i><i class="art-line long"></i><i class="art-line short"></i><i class="art-line last"></i>
    <i class="art-stamp"></i>
  </div>
  <div class="art-frame"><i></i><i></i><i></i><i></i><b></b></div>
</div>`;

export function topBar(title, backLabel = 'Back', action = '<span class="topbar-spacer" aria-hidden="true"></span>') {
  return `<header class="topbar"><button class="icon-button" id="screen-back" type="button" aria-label="${esc(backLabel)}">${icon('back')}</button>
    <div>${esc(title)}</div>${action}</header>`;
}

export async function api(route, { method = 'GET', body, signal } = {}) {
  let response;
  try {
    response = await fetch(`/api/${route}`, {
      method, signal, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Connection lost. Check your connection and try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'The app could not complete that action. Try again.');
    error.status = response.status;
    error.code = data.code;
    error.retryAfter = Number(data.retryAfter) || 0;
    if (response.status === 401) window.dispatchEvent(new Event('session-expired'));
    throw error;
  }
  return data;
}

export function setStatus(target, text, kind = 'error') {
  target.textContent = text;
  target.dataset.kind = kind;
  target.hidden = !text;
}

export function busy(button, text) {
  const old = button.innerHTML;
  button.textContent = text;
  button.disabled = true;
  return () => {
    button.innerHTML = old;
    button.disabled = false;
  };
}

export function focusHeading(root) {
  const heading = root.querySelector('h1');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

export function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(blob);
  });
}

export function phoneAction(phone, index) {
  if (!phone?.e164 || phone.type === 'fax') return '';
  if (phone.type === 'mobile') {
    return `<button class="icon-button whatsapp" type="button" data-whatsapp="${index}" aria-label="WhatsApp ${esc(phone.number)}">${icon('whatsapp')}</button>`;
  }
  const dial = `${phone.e164}${phone.extension ? `;ext=${phone.extension}` : ''}`;
  return `<a class="icon-button" href="tel:${esc(dial)}" aria-label="Call ${esc(phone.number)}">${icon('call')}</a>`;
}

function isOutsideDialog(dialog, event) {
  if (event.target !== dialog) return false;
  const rect = dialog.getBoundingClientRect();
  return event.clientY < rect.top || event.clientY > rect.bottom ||
    event.clientX < rect.left || event.clientX > rect.right;
}

export function dismissOnBackdrop(dialog, canClose = () => true) {
  let downOutside = false;
  dialog.addEventListener('pointerdown', event => {
    downOutside = isOutsideDialog(dialog, event);
  });
  dialog.addEventListener('pointercancel', () => {
    downOutside = false;
  });
  dialog.addEventListener('click', event => {
    if (downOutside && isOutsideDialog(dialog, event) && canClose()) dialog.close();
    downOutside = false;
  });
}


// A bottom sheet that asks the user to confirm a destructive action.
export function confirmSheet(root, { title, message, confirm }) {
  return new Promise(resolve => {
    root.insertAdjacentHTML('beforeend', `<dialog class="sheet" id="confirm-dialog"><div class="sheet-inner">
      <div class="sheet-title"><h2>${esc(title)}</h2></div>
      <p class="confirm-message">${esc(message)}</p>
      <div class="confirm-actions">
        <button type="button" class="button secondary" data-answer="no">Cancel</button>
        <button type="button" class="button danger" data-answer="yes">${esc(confirm)}</button>
      </div>
    </div></dialog>`);
    const dialog = root.querySelector('#confirm-dialog');
    let answer = false;
    dialog.addEventListener('click', event => {
      const choice = event.target.closest('[data-answer]');
      if (!choice) return;
      answer = choice.dataset.answer === 'yes';
      dialog.close();
    });
    dismissOnBackdrop(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(answer);
    }, { once: true });
    dialog.showModal();
  });
}
