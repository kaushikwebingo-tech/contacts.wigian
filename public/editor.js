import { api, base64, busy, esc, icon, phoneAction, setStatus, topBar } from './ui.js';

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

const phoneTypes = [
  ['unknown', 'Auto detect'], ['mobile', 'Mobile'], ['landline', 'Landline'], ['fax', 'Fax']
];

function row(section, value = '', index = 0) {
  let fields;
  if (section.key === 'phones') {
    fields = `<div class="phone-row-fields">
      <label class="edit-value"><span>Phone number</span><input type="tel" data-field="number" maxlength="80" value="${esc(value?.number)}"></label>
      <span class="phone-action">${phoneAction(value, index)}</span></div>
      <div class="row-fields">
        <label class="edit-value"><span>Phone label</span><input data-field="label" maxlength="80" value="${esc(value?.label)}"></label>
        <label class="edit-value"><span>Phone type</span><select data-field="type">${phoneTypes.map(([type, label]) =>
          `<option value="${type}" ${type === (value?.type || 'unknown') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      </div>`;
  } else if (section.multi) {
    const address = section.key === 'addresses';
    fields = `<label class="edit-value"><span>${address ? 'Address label' : 'Field name'}</span>
      <input data-field="label" maxlength="80" value="${esc(value?.label)}"></label>
      <label class="edit-value"><span>${address ? 'Address' : 'Field value'}</span>
      <textarea data-field="value" aria-label="${address ? 'Address' : 'Field value'}" maxlength="500" rows="2">${esc(value?.value)}</textarea></label>`;
  } else {
    fields = `<input type="text" inputmode="${section.type === 'email' ? 'email' : 'url'}" data-field="value" aria-label="${esc(section.add)}" maxlength="${section.key === 'emails' ? 254 : 300}" value="${esc(value)}">`;
  }
  return `<div class="edit-row"><div class="edit-row-fields">${fields}</div>
    <button class="icon-button remove-row" type="button" data-remove aria-label="Remove ${esc(section.add)}">${icon('close')}</button></div>`;
}

function formSection(section, values) {
  return `<section class="edit-section" data-section="${section.key}" ${values.length ? '' : 'hidden'}>
    <div class="edit-heading"><h2>${icon(section.icon)}${esc(section.title)}</h2>
    <button type="button" class="text-button add-row" data-add="${section.key}" aria-label="Add ${esc(section.add)}" ${values.length >= section.max ? 'disabled' : ''}>${icon('plus')} Add</button></div>
    <div class="edit-rows">${values.map((value, index) => row(section, value, index)).join('')}</div>
  </section>`;
}

export function open(context) {
  const { root, options, screen, back, capture, detail, saved } = context;
  const initial = options.contact ?? {};
  const [frontPhoto, backPhoto] = options.scan?.photos ?? [];
  const key = options.requestKey ?? crypto.randomUUID();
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
  screen('editor', `${topBar('New contact', options.scan ? 'Back to card capture' : 'Back to attendees')}
    <main class="flow editor">
      <h1>Review contact</h1>
      <p class="flow-hint">Check the details and add any notes before saving.</p>
      <form id="contact-form">
        <section class="edit-section identity">
          <h2>${icon('person')}Contact details</h2>
          <label class="field"><span>Full name</span><input name="name" autocomplete="off" required maxlength="160" aria-describedby="name-hint" value="${esc(initial.name)}"></label>
          <p class="edit-hint" id="name-hint" ${initial.name ? 'hidden' : ''}>Enter the attendee’s name to save the contact.</p>
          ${identityFields.map(({ key, label }) => `<label class="field" ${initial[key] ? '' : 'hidden'}>
            <span>${label}</span><input name="${key}" autocomplete="off" maxlength="160" value="${esc(initial[key])}"></label>`).join('')}
        </section>
        ${sections.map(section => formSection(section, initial[section.key] ?? [])).join('')}
        <section class="edit-section" id="more-details" ${missingFields.every(field => field.present) ? 'hidden' : ''}>
          <h2>Add details</h2>
          <div class="add-details-options">${missingFields.map(field => `<button class="button secondary" type="button"
            data-reveal="${field.key}" ${field.present ? 'hidden' : ''}>${icon('plus')} ${field.label}</button>`).join('')}</div>
        </section>
        <section class="edit-section">
          <h2>${icon('note')}Remarks</h2>
          <label class="field"><span>Note</span><textarea name="remark" placeholder="What did you discuss?" rows="3" maxlength="2000">${esc(initial.remark ?? options.scan?.draft?.contact?.remark)}</textarea></label>
          <div id="voice-note"><button type="button" class="button secondary full" id="voice-load">${icon('mic')} Record voice note</button></div>
        </section>
        <div class="editor-footer">
          <p id="save-status" class="status" role="status" hidden></p>
          <button id="save-contact" class="button primary full" type="submit">${icon('check')} Save contact</button>
        </div>
      </form>
    </main>`, () => {
      active = false;
      clearTimeout(inspectTimer);
      voiceCleanup();
    });

  const form = root.querySelector('#contact-form');
  const status = root.querySelector('#save-status');
  const saveButton = root.querySelector('#save-contact');
  const moreDetails = root.querySelector('#more-details');
  const phoneRows = () => [...form.querySelectorAll('[data-section="phones"] .edit-row')];

  function showDetailOption(key, show) {
    const option = moreDetails.querySelector(`[data-reveal="${key}"]`);
    option.hidden = !show;
    moreDetails.hidden = !moreDetails.querySelector('[data-reveal]:not([hidden])');
    return option;
  }

  function addRow(section, group) {
    const list = group.querySelector('.edit-rows');
    if (list.children.length >= section.max) return;
    list.insertAdjacentHTML('beforeend', row(section));
    group.hidden = false;
    list.lastElementChild.querySelector('input').focus();
    group.querySelector('[data-add]').disabled = list.children.length >= section.max;
  }

  function readRow(element, section) {
    const value = Object.fromEntries([...element.querySelectorAll('[data-field]')].map(field => [field.dataset.field, field.value]));
    return section.multi || section.key === 'phones' ? value : value.value;
  }

  function readContact() {
    const fields = Object.fromEntries(['name', 'role', 'company', 'remark'].map(name => [name, form.elements[name].value]));
    return { ...fields, ...Object.fromEntries(sections.map(section => [section.key,
      [...form.querySelectorAll(`[data-section="${section.key}"] .edit-row`)].map(element => readRow(element, section))])) };
  }

  function inspect() {
    const version = ++inspectVersion;
    clearTimeout(inspectTimer);
    const rows = phoneRows();
    rows.forEach(row => { row.querySelector('.phone-action').innerHTML = ''; });
    if (!rows.length) return;
    inspectTimer = setTimeout(async () => {
      try {
        const { phones } = await api('phones/inspect', {
          method: 'POST', body: { phones: rows.map(item => readRow(item, sections[0])) }
        });
        if (!active || version !== inspectVersion) return;
        rows.forEach((item, index) => {
          item.querySelector('.phone-action').innerHTML = phoneAction(phones[index], index);
        });
      } catch {
        // Phone links return after the next edit or a successful save.
      }
    }, 280);
  }

  function returnToCapture() {
    if (!options.scan) return back();
    options.scan.draft = { ...options, contact: readContact(), voice, requestKey: key, snapshot: saveSnapshot };
    const draft = options.scan.draft;
    capture({ scan: options.scan, draft });
  }

  async function persist() {
    if (committed) return committed;
    if (recording) throw new Error('Stop the voice recording before saving.');
    if (!form.reportValidity()) return null;
    saveSnapshot ??= {
      contact: readContact(), requestKey: key,
      photos: context.config.media && frontPhoto ? { front: frontPhoto.data, back: backPhoto?.data } : undefined,
      voice: voice ? { type: voice.type, data: await base64(voice) } : undefined
    };
    try {
      ({ contact: committed } = await api('contacts', { method: 'POST', body: saveSnapshot }));
      if (active) saved(committed);
      return committed;
    } catch (error) {
      if (error.status >= 400 && error.status < 500) {
        saveSnapshot = null;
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
  };
  async function loadVoice(autoStart = false) {
    const holder = root.querySelector('#voice-note');
    const module = await import('./voice.js');
    if (!active) return;
    voiceCleanup = module.mount(holder, { voice, autoStart, change: onVoiceChanged });
  }
  if (voice) loadVoice();
  if (initial.phones?.some(phone => phone.number && !phone.e164)) inspect();
  if (saveSnapshot) freezeDraft();
  form.addEventListener('submit', save);
  root.querySelector('#screen-back').addEventListener('click', () => {
    if (!sending && !recording && !saveSnapshot) returnToCapture();
    else if (!sending && saveSnapshot) setStatus(status, 'Retry the previous save before leaving.', 'info');
    else if (recording) setStatus(status, 'Stop the voice recording first.', 'info');
  });
  form.addEventListener('input', event => {
    if (event.target === form.elements.name) root.querySelector('#name-hint').hidden = Boolean(event.target.value.trim());
    if (event.target.closest('[data-section="phones"]')) inspect();
  });
  form.addEventListener('click', event => {
    const add = event.target.closest('[data-add]');
    const reveal = event.target.closest('[data-reveal]');
    const remove = event.target.closest('[data-remove]');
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
        identity.closest('label').hidden = false;
        identity.focus();
      } else {
        addRow(sections.find(item => item.key === key), form.querySelector(`[data-section="${key}"]`));
      }
    }
    if (add) {
      addRow(sections.find(item => item.key === add.dataset.add), add.closest('.edit-section'));
    }
    if (remove) {
      const section = remove.closest('.edit-section');
      const next = remove.closest('.edit-row').nextElementSibling;
      remove.closest('.edit-row').remove();
      const addButton = section.querySelector('[data-add]');
      addButton.disabled = false;
      if (!section.querySelector('.edit-row')) {
        section.hidden = true;
        showDetailOption(section.dataset.section, true).focus();
      } else {
        (next?.querySelector('input') ?? addButton).focus();
      }
      if (section.dataset.section === 'phones') inspect();
    }
  });
}
