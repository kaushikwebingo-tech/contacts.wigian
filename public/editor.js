import * as queue from './queue.js';
import { api, base64, busy, confirmSheet, dismissOnBackdrop, esc, icon, phoneAction, setStatus, topBar } from './ui.js';

const sections = [
  { key: 'phones', title: 'Phone numbers', add: 'number', icon: 'call', max: 20 },
  { key: 'emails', title: 'Email addresses', add: 'email', icon: 'mail', max: 20, type: 'email' },
  { key: 'addresses', title: 'Addresses', add: 'address', icon: 'pin', max: 20, multi: true },
  { key: 'websites', title: 'Websites', add: 'website', icon: 'link', max: 20, type: 'text' },
  { key: 'extras', title: 'Other details', add: 'field', icon: 'note', max: 30, multi: true }
];

const identityFields = [
  { key: 'role', label: 'Job title' },
  { key: 'company', label: 'Company' }
];

const phoneTypeNames = { mobile: 'Mobile', landline: 'Landline', fax: 'Fax' };
const singleLabels = { emails: 'Email', websites: 'Website' };
let rowId = 0;

const phoneLabel = phone => phone?.label || phoneTypeNames[phone?.type] || 'Phone';

// One detail per line: a fixed label on the left, the editable value on the right.
function kvRow(label, control, { action = '', labelControl = '' } = {}) {
  const id = `kv-${++rowId}`;
  return `<div class="kv-row" data-row>
    ${labelControl || `<span class="kv-label" id="${id}">${esc(label)}</span>`}
    <div class="kv-value">${control.replaceAll('%ID%', id)}</div>
    ${action}
  </div>`;
}

function row(section, value = '', index = 0) {
  if (section.key === 'phones') {
    return kvRow(phoneLabel(value), `<input class="kv-input" type="tel" data-field="number" maxlength="80" autocomplete="off"
        aria-labelledby="%ID%" value="${esc(value?.number)}" placeholder="Phone number">
      <input type="hidden" data-field="label" value="${esc(value?.label)}">
      <input type="hidden" data-field="type" value="${esc(value?.type || 'unknown')}">`,
    { action: `<span class="phone-action">${phoneAction(value, index)}</span>` });
  }
  if (section.multi) {
    const address = section.key === 'addresses';
    const label = value?.label || (address ? 'Address' : '');
    const control = `<textarea class="kv-input" data-field="value" rows="1" maxlength="500" aria-labelledby="%ID%"
      placeholder="${address ? 'Address' : 'Value'}">${esc(value?.value)}</textarea>`;
    if (label) return kvRow(label, `${control}<input type="hidden" data-field="label" value="${esc(value?.label)}">`);
    // A detail added by hand needs a name before its value.
    return kvRow('', control.replace('aria-labelledby="%ID%"', 'aria-label="Value"'), {
      labelControl: '<input class="kv-label kv-label-input" data-field="label" maxlength="80" placeholder="Label" aria-label="Label">'
    });
  }
  return kvRow(singleLabels[section.key], `<input class="kv-input" type="text" inputmode="${section.type === 'email' ? 'email' : 'url'}"
    data-field="value" autocomplete="off" autocapitalize="off" spellcheck="false" aria-labelledby="%ID%"
    maxlength="${section.key === 'emails' ? 254 : 300}" value="${esc(value)}" placeholder="${esc(singleLabels[section.key])}">`);
}

function formSection(section, values) {
  return `<section class="edit-section" data-section="${section.key}" ${values.length ? '' : 'hidden'}>
    <div class="edit-heading"><h2>${esc(section.title)}</h2>
    <button type="button" class="text-button add-row" data-add="${section.key}" aria-label="Add ${esc(section.add)}" ${values.length >= section.max ? 'disabled' : ''}>${icon('plus')} Add</button></div>
    <div class="kv-list edit-rows">${values.map((value, index) => row(section, value, index)).join('')}</div>
  </section>`;
}

export async function open(context) {
  const item = await queue.get(context.options.queueId);
  if (!context.current()) return;
  if (!item) return context.back('This card was already saved or removed.');
  show(context, item);
}

function show(context, item) {
  if (item.status === 'ready') {
    return form(context, {
      queueId: item.id,
      contact: item.draft?.contact ?? { ...item.contact, remark: item.draft?.remark ?? '' },
      photos: [item.front, item.back].filter(Boolean),
      voice: item.draft?.voice ?? null,
      requestKey: item.requestKey,
      snapshot: item.snapshot,
      animate: !item.revealed
    });
  }
  reading(context, item);
}

function reading(context, item) {
  const { root, screen, back, capture } = context;
  const busyReading = queue.isReading(item.id) || (item.status === 'pending' && !item.error);
  const url = URL.createObjectURL(item.front);
  let active = true;
  let unsubscribe = () => {};
  screen('reading', `${topBar(busyReading ? 'Reading card' : 'Card not read', 'Back to attendees')}
    <main class="flow reading${busyReading ? '' : ' reading-stopped'}">
      <div class="scan-stage"><img src="${esc(url)}" alt="Front of the business card"><span class="scan-beam" aria-hidden="true"></span></div>
      ${busyReading ? `<h1>Reading card…</h1>
        <p class="flow-hint">Picking out the name, numbers, email and other details.</p>
        <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        <button id="review-later" type="button" class="button secondary full">Review later</button>
        <p class="capture-note">The card is already saved on this phone. You can leave this screen.</p>` : `
        <h1>${item.status === 'failed' ? 'Couldn’t read this card' : 'Waiting to read'}</h1>
        <p class="status" data-kind="${item.status === 'failed' ? 'error' : 'info'}" role="status">${esc(item.error || 'This card will be read shortly.')}</p>
        <div class="reading-actions">
          <button id="read-again" type="button" class="button primary full">${icon('retake')} Try again</button>
          <div class="capture-secondary">
            <button id="retake-card" type="button" class="button secondary">${icon('camera')} Retake</button>
            <button id="enter-manually" type="button" class="button secondary">${icon('note')} Type details</button>
          </div>
          <button id="discard-card" type="button" class="text-button full danger-text">Discard this card</button>
        </div>`}
    </main>`, () => {
    active = false;
    unsubscribe();
    URL.revokeObjectURL(url);
  });

  root.querySelector('#screen-back').addEventListener('click', () => back());
  root.querySelector('#review-later')?.addEventListener('click', () => back('Card saved. It will appear under To review.'));
  root.querySelector('#read-again')?.addEventListener('click', async () => {
    await queue.update(item.id, { status: 'pending', error: '' });
    queue.extract(item.id);
  });
  root.querySelector('#retake-card')?.addEventListener('click', () => capture({ replaceId: item.id }));
  root.querySelector('#enter-manually')?.addEventListener('click', async () => {
    const updated = await queue.update(item.id, { status: 'ready', contact: {}, error: '', revealed: true });
    if (active && updated) show(context, updated);
  });
  root.querySelector('#discard-card')?.addEventListener('click', async () => {
    if (!await confirmSheet(root, { title: 'Discard this card?', message: 'The photos and any notes for this card will be removed from this phone.', confirm: 'Discard card' })) return;
    await queue.remove(item.id);
    if (active) back('Card discarded.');
  });

  let state = `${item.status}|${busyReading}|${item.error}`;
  unsubscribe = queue.subscribe(async () => {
    const next = await queue.get(item.id);
    if (!active) return;
    if (!next) return back('This card was already saved or removed.');
    const nextBusy = queue.isReading(next.id) || (next.status === 'pending' && !next.error);
    const nextState = `${next.status}|${nextBusy}|${next.error}`;
    if (nextState === state) return;
    state = nextState;
    show(context, next);
  });
  if (item.status === 'pending' && !item.error && !queue.isReading(item.id)) queue.extract(item.id);
}

function form(context, options) {
  const { root, screen, back, detail, saved } = context;
  const initial = options.contact ?? {};
  const [frontPhoto, backPhoto] = options.photos ?? [];
  const key = options.requestKey ?? crypto.randomUUID();
  const queueId = options.queueId;
  const photoUrls = (options.photos ?? []).map(photo => URL.createObjectURL(photo));
  let draftTimer;
  let draftWrite = Promise.resolve();
  let voice = options.voice;
  let recording = false;
  let voiceCleanup = () => {};
  let active = true;
  let inspectTimer;
  let inspectVersion = 0;
  let sending = false;
  let committed;
  let saveSnapshot = options.snapshot;
  const missingFields = [
    ...identityFields.map(field => ({ key: field.key, label: field.label, present: Boolean(initial[field.key]) })),
    ...sections.map(section => ({ key: section.key, label: section.key === 'extras' ? 'Other field' : section.title,
      present: Boolean(initial[section.key]?.length) }))
  ];
  const found = ['name', 'role', 'company'].filter(field => initial[field]).length +
    sections.reduce((total, section) => total + (initial[section.key]?.length ?? 0), 0);
  screen('editor', `${topBar('New contact', 'Back to attendees')}
    <main class="flow editor">
      <h1>Review contact</h1>
      <div class="review-meta">
        ${found ? `<span class="found-chip">${icon('check')} ${found} detail${found === 1 ? '' : 's'} found</span>` : '<p class="flow-hint">Type the details from the card.</p>'}
        ${photoUrls.length ? `<div class="review-photos">${photoUrls.map((url, index) => `<button type="button" class="card-thumb" data-photo="${index}"
          aria-label="View ${index ? 'back' : 'front'} of the card"><img src="${esc(url)}" alt=""></button>`).join('')}</div>` : ''}
      </div>
      <form id="contact-form">
        <section class="edit-section identity">
          <div class="edit-heading"><h2>Contact</h2></div>
          <div class="kv-list">
            <label class="kv-row" data-identity="name"><span class="kv-label">Name</span>
              <span class="kv-value"><input class="kv-input kv-strong" name="name" autocomplete="off" required maxlength="160"
                aria-describedby="name-hint" placeholder="Full name" value="${esc(initial.name)}"></span></label>
            ${identityFields.map(({ key, label }) => `<label class="kv-row" data-identity="${key}" ${initial[key] ? '' : 'hidden'}>
              <span class="kv-label">${label}</span><span class="kv-value"><input class="kv-input" name="${key}" autocomplete="off"
                maxlength="160" placeholder="${label}" value="${esc(initial[key])}"></span></label>`).join('')}
          </div>
          <p class="edit-hint" id="name-hint" ${initial.name ? 'hidden' : ''}>Enter the attendee’s name to save the contact.</p>
        </section>
        ${sections.map(section => formSection(section, initial[section.key] ?? [])).join('')}
        <section class="edit-section" id="more-details" ${missingFields.every(field => field.present) ? 'hidden' : ''}>
          <div class="edit-heading"><h2>Add details</h2></div>
          <div class="add-details-options">${missingFields.map(field => `<button class="button secondary" type="button"
            data-reveal="${field.key}" ${field.present ? 'hidden' : ''}>${icon('plus')} ${field.label}</button>`).join('')}</div>
        </section>
        <section class="edit-section">
          <div class="edit-heading"><h2>Remarks</h2></div>
          <div class="kv-list kv-note"><textarea class="kv-input" name="remark" aria-label="Note" placeholder="What did you discuss?" rows="3" maxlength="2000">${esc(initial.remark)}</textarea></div>
          <div id="voice-note"><button type="button" class="button secondary full" id="voice-load">${icon('mic')} Record voice note</button></div>
        </section>
        <div class="editor-footer">
          <p id="save-status" class="status" role="status" hidden></p>
          <div class="footer-actions">
            <button id="footer-whatsapp" class="button whatsapp-cta" type="button" hidden>${icon('whatsapp')} WhatsApp</button>
            <button id="save-contact" class="button primary full" type="submit">${icon('check')} Save contact</button>
          </div>
        </div>
      </form>
    </main>
    <dialog id="photo-viewer" class="photo-viewer" aria-label="Business card photo">
      <button type="button" class="icon-button" id="close-photo" aria-label="Close">${icon('close')}</button><img alt="Business card">
    </dialog>`, () => {
      active = false;
      clearTimeout(inspectTimer);
      flushDraft();
      voiceCleanup();
      photoUrls.forEach(url => URL.revokeObjectURL(url));
    });

  const form = root.querySelector('#contact-form');
  const status = root.querySelector('#save-status');
  const saveButton = root.querySelector('#save-contact');
  const moreDetails = root.querySelector('#more-details');
  const phoneRows = () => [...form.querySelectorAll('[data-section="phones"] [data-row]')];

  // Grow address and note boxes with their text instead of scrolling inside them.
  function fit(textarea) {
    if (CSS.supports?.('field-sizing', 'content')) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }

  function showDetailOption(key, show) {
    const option = moreDetails.querySelector(`[data-reveal="${key}"]`);
    option.hidden = !show;
    moreDetails.hidden = !moreDetails.querySelector('[data-reveal]:not([hidden])');
    moreDetails.classList.remove('reveal');
    return option;
  }

  function addRow(section, group) {
    const list = group.querySelector('.edit-rows');
    if (list.children.length >= section.max) return;
    list.insertAdjacentHTML('beforeend', row(section));
    group.hidden = false;
    group.classList.remove('reveal');
    list.lastElementChild.querySelector('input:not([type="hidden"]), textarea').focus();
    group.querySelector('[data-add]').disabled = list.children.length >= section.max;
  }

  function readRow(element, section) {
    const value = Object.fromEntries([...element.querySelectorAll('[data-field]')].map(field => [field.dataset.field, field.value]));
    return section.multi || section.key === 'phones' ? value : value.value;
  }

  function readContact() {
    const fields = Object.fromEntries(['name', 'role', 'company', 'remark'].map(name => [name, form.elements[name].value]));
    return { ...fields, ...Object.fromEntries(sections.map(section => [section.key,
      [...form.querySelectorAll(`[data-section="${section.key}"] [data-row]`)].map(element => readRow(element, section))])) };
  }

  function inspect() {
    const version = ++inspectVersion;
    clearTimeout(inspectTimer);
    const rows = phoneRows();
    rows.forEach(row => { row.querySelector('.phone-action').innerHTML = ''; });
    updateFooter([]);
    if (!rows.length) return;
    inspectTimer = setTimeout(async () => {
      try {
        const { phones } = await api('phones/inspect', {
          method: 'POST', body: { phones: rows.map(item => readRow(item, sections[0])) }
        });
        if (!active || version !== inspectVersion) return;
        rows.forEach((item, index) => {
          item.querySelector('.phone-action').innerHTML = phoneAction(phones[index], index);
          item.querySelector('.kv-label').textContent = phoneLabel({ label: item.querySelector('[data-field="label"]').value, type: phones[index]?.type });
        });
        updateFooter(phones);
      } catch {
        // Phone links return after the next edit or a successful save.
      }
    }, 280);
  }

  async function persist() {
    if (committed) return committed;
    if (recording) throw new Error('Stop the voice recording before saving.');
    if (!form.reportValidity()) return null;
    saveSnapshot ??= {
      contact: readContact(), requestKey: key,
      photos: context.config.media && frontPhoto
        ? { front: await base64(frontPhoto), back: backPhoto ? await base64(backPhoto) : undefined } : undefined,
      voice: voice ? { type: voice.type, data: await base64(voice) } : undefined
    };
    if (queueId) await queue.update(queueId, { snapshot: saveSnapshot }).catch(() => {});
    try {
      ({ contact: committed } = await api('contacts', { method: 'POST', body: saveSnapshot }));
      clearTimeout(draftTimer);
      if (queueId) await draftWrite.then(() => queue.remove(queueId)).catch(() => {});
      saved(committed);
      return committed;
    } catch (error) {
      if (error.status >= 400 && error.status < 500) {
        saveSnapshot = null;
        if (queueId) queue.update(queueId, { snapshot: null }).catch(() => {});
        unfreezeDraft?.();
      }
      else if (active) {
        const uploadFailed = error.code === 'media_upload_failed';
        const message = uploadFailed ? error.message : 'The save result is unknown. Retry to check the same save.';
        setStatus(status, message, uploadFailed ? 'error' : 'info');
        freezeDraft();
      }
      throw error;
    }
  }

  let unfreezeDraft;
  function freezeDraft() {
    if (unfreezeDraft) return;
    const controls = [...form.querySelectorAll('input, textarea, select, [data-add], [data-reveal], [data-remove], #voice-note button, [data-whatsapp]')]
      .filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    unfreezeDraft = () => {
      controls.forEach(control => { control.disabled = false; });
      unfreezeDraft = null;
    };
  }

  async function save(event) {
    event.preventDefault();
    if (sending) return;
    sending = true;
    const done = busy(saveButton, context.config.media && (frontPhoto || voice) ? 'Saving contact and media…' : 'Saving…');
    setStatus(status, '');
    try {
      const result = await persist();
      if (result && active) back('Contact saved');
    } catch (error) {
      if (active && !saveSnapshot) setStatus(status, error.message);
    } finally {
      done();
      sending = false;
    }
  }

  async function send(index, trigger) {
    if (!form.reportValidity() || sending) return;
    const done = busy(trigger, 'Opening…');
    try {
      const supplied = readContact();
      const { phones } = await api('phones/inspect', { method: 'POST', body: { phones: supplied.phones } });
      const recipient = phones[index];
      if (!active || recipient?.type !== 'mobile') return;
      const { openMessage } = await import('./contact.js');
      if (!active) return;
      openMessage(root, context.config, supplied, recipient, {
        senderName: context.staff.name, getContact: persist, afterClose: () => { if (committed && active) detail(committed); }
      });
    } catch (error) {
      if (active) setStatus(status, error.message);
    } finally {
      done();
    }
  }

  const onVoiceChanged = (blob, busyRecording) => {
    voice = blob;
    recording = busyRecording;
    queueDraft();
  };

  // Keep edits on the phone so a reload or a busy moment never loses them.
  function flushDraft() {
    clearTimeout(draftTimer);
    if (!queueId || committed) return;
    const contact = readContact();
    const keptVoice = voice ?? null;
    draftWrite = draftWrite.then(() => committed ? null :
      queue.update(queueId, { draft: { contact, voice: keptVoice } })).catch(() => {});
  }
  function queueDraft() {
    clearTimeout(draftTimer);
    if (queueId && !committed) draftTimer = setTimeout(flushDraft, 400);
  }

  const footerWhatsApp = root.querySelector('#footer-whatsapp');
  function updateFooter(phones) {
    const index = phones.findIndex(phone => phone?.type === 'mobile' && phone.e164);
    footerWhatsApp.hidden = index < 0;
    footerWhatsApp.dataset.whatsapp = String(index);
  }
  footerWhatsApp.addEventListener('click', () => send(Number(footerWhatsApp.dataset.whatsapp), footerWhatsApp));

  const viewer = root.querySelector('#photo-viewer');
  dismissOnBackdrop(viewer);
  root.querySelector('#close-photo').addEventListener('click', () => viewer.close());
  root.querySelectorAll('[data-photo]').forEach(button => button.addEventListener('click', () => {
    viewer.querySelector('img').src = photoUrls[Number(button.dataset.photo)];
    viewer.showModal();
  }));
  async function loadVoice(autoStart = false) {
    const holder = root.querySelector('#voice-note');
    const module = await import('./voice.js');
    if (!active) return;
    voiceCleanup = module.mount(holder, { voice, autoStart, change: onVoiceChanged });
  }
  if (voice) loadVoice();
  updateFooter(initial.phones ?? []);
  if (initial.phones?.some(phone => phone.number && !phone.e164)) inspect();
  if (saveSnapshot) {
    freezeDraft();
    setStatus(status, 'The last save didn’t finish. Tap Save contact to check it again.', 'info');
  }
  form.querySelectorAll('textarea').forEach(fit);
  if (options.animate) reveal();
  form.addEventListener('submit', save);
  root.querySelector('#screen-back').addEventListener('click', () => {
    if (sending) return;
    if (recording) return setStatus(status, 'Stop the voice recording first.', 'info');
    back(queueId ? 'Card kept under To review.' : '');
  });

  // Show each detail read from the card one after another.
  function reveal() {
    const units = [...form.querySelectorAll('.identity .kv-row:not([hidden]), .edit-section[data-section]:not([hidden]), .edit-section[data-section]:not([hidden]) [data-row]')];
    const step = Math.min(110, 1500 / Math.max(1, units.length));
    units.forEach((unit, index) => {
      unit.classList.add('reveal');
      unit.style.setProperty('--delay', `${Math.round(120 + index * step)}ms`);
    });
    const rest = [...form.querySelectorAll('.edit-section:not(.identity):not([data-section])')];
    rest.forEach(unit => {
      unit.classList.add('reveal');
      unit.style.setProperty('--delay', `${Math.round(160 + units.length * step)}ms`);
    });
    // Sections shown later (for example after clearing a value) must not replay the delayed entrance.
    setTimeout(() => form.querySelectorAll('.reveal').forEach(unit => unit.classList.remove('reveal')), 3000);
    if (queueId) queue.update(queueId, { revealed: true }).catch(() => {});
  }
  form.addEventListener('input', queueDraft);
  form.addEventListener('change', queueDraft);
  form.addEventListener('input', event => {
    if (event.target === form.elements.name) root.querySelector('#name-hint').hidden = Boolean(event.target.value.trim());
    if (event.target.closest('[data-section="phones"]')) inspect();
  });
  form.addEventListener('click', event => {
    const add = event.target.closest('[data-add]');
    const reveal = event.target.closest('[data-reveal]');
    const message = event.target.closest('[data-whatsapp]');
    if (message) return send(Number(message.dataset.whatsapp), message);
    if (event.target.closest('#voice-load')) {
      const button = event.target.closest('#voice-load');
      const done = busy(button, 'Opening microphone…');
      loadVoice(true).catch(() => setStatus(status, 'Couldn’t open the voice recorder.')).finally(done);
      return;
    }
    if (reveal) {
      const key = reveal.dataset.reveal;
      showDetailOption(key, false);
      const identity = form.elements.namedItem(key);
      if (identity) {
        identity.closest('.kv-row').hidden = false;
        identity.focus();
      } else {
        addRow(sections.find(item => item.key === key), form.querySelector(`[data-section="${key}"]`));
      }
    }
    if (add) {
      addRow(sections.find(item => item.key === add.dataset.add), add.closest('.edit-section'));
    }
    if (add || reveal) queueDraft();
  });
  form.addEventListener('input', event => {
    if (event.target.matches('textarea')) fit(event.target);
  });
  // Clearing a value removes that line once you leave it.
  form.addEventListener('focusout', event => {
    const line = event.target.closest('[data-row]');
    if (!line || line.contains(event.relatedTarget)) return;
    const empty = [...line.querySelectorAll('input:not([type="hidden"]), textarea')].every(field => !field.value.trim());
    if (!empty) return;
    const section = line.closest('.edit-section');
    line.classList.add('is-leaving');
    setTimeout(() => {
      if (!line.isConnected) return;
      line.remove();
      section.querySelector('[data-add]').disabled = false;
      if (!section.querySelector('[data-row]')) {
        section.hidden = true;
        showDetailOption(section.dataset.section, true);
      }
      if (section.dataset.section === 'phones') inspect();
      queueDraft();
    }, 180);
  });
}
