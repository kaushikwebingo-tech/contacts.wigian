import { api, busy, dismissOnBackdrop, esc, icon, initials, phoneAction, setStatus, topBar } from './ui.js';

function section(title, iconName, markup) {
  return markup ? `<section class="detail-section"><h2>${icon(iconName)}${esc(title)}</h2>${markup}</section>` : '';
}

function entry(label, value, action = '') {
  return `<div class="detail-row"><div>${label ? `<span class="detail-label">${esc(label)}</span>` : ''}
    <p>${esc(value)}</p></div>${action}</div>`;
}

export function open({ root, screen, back, config, staff, options }) {
  const { contact, notice } = options;
  const phoneTypes = { mobile: 'Mobile', landline: 'Landline', fax: 'Fax', unknown: 'Phone' };
  screen('contact', `${topBar('Contact details', 'Back to attendees')}
    <main class="flow detail">
      <div class="detail-identity">
        <span class="avatar tone-${contact.name.codePointAt(0) % 4}" aria-hidden="true">${esc(initials(contact.name))}</span>
        <h1>${esc(contact.name)}</h1>
        ${contact.role ? `<p>${esc(contact.role)}</p>` : ''}
        ${contact.company ? `<p>${esc(contact.company)}</p>` : ''}
      </div>
      ${notice ? `<p class="status" data-kind="success" role="status">${esc(notice)}</p>` : ''}
      ${section('Phone numbers', 'call', contact.phones.map((phone, index) =>
        entry(phone.label || phoneTypes[phone.type], phone.number, phoneAction(phone, index))).join(''))}
      ${section('Email addresses', 'mail', contact.emails.map(value => entry('', value)).join(''))}
      ${section('Addresses', 'pin', contact.addresses.map(value => entry(value.label, value.value)).join(''))}
      ${section('Websites', 'link', contact.websites.map(value => entry('', value)).join(''))}
      ${section('Other details', 'note', contact.extras.map(value => entry(value.label, value.value)).join(''))}
      ${section('Business card', 'photo', (contact.cardSides ?? []).map(side =>
        `<a class="button secondary card-photo-link" href="/api/contacts/${encodeURIComponent(contact.id)}/media/${esc(side)}" target="_blank" rel="noopener noreferrer">${icon('photo')} ${side === 'front' ? 'View front' : 'View back'}</a>`).join(''))}
      ${section('Remarks', 'note', (contact.remark ? entry('', contact.remark) : '') +
        (contact.hasAudio ? `<audio class="saved-voice" controls preload="none" src="/api/contacts/${encodeURIComponent(contact.id)}/voice"></audio>` : ''))}
    </main>`);
  root.querySelector('#screen-back').addEventListener('click', () => back());
  root.querySelectorAll('[data-whatsapp]').forEach(button => button.addEventListener('click', () => {
    const phone = contact.phones[Number(button.dataset.whatsapp)];
    openMessage(root, config, contact, phone, { senderName: staff.name, getContact: () => contact });
  }));
}

export function openMessage(root, config, person, recipient, { senderName, getContact, afterClose } = {}) {
  if (root.querySelector('#message-dialog')) return;
  const settings = config.messaging;
  const greeting = settings?.greeting?.replace(/\{(name|sender)\}/g, (_, slot) =>
    slot === 'name' ? person.name.trim() : senderName);
  const ready = Boolean(settings?.ready);
  const saved = Boolean(person.id);

  function templateButton(label, iconName, href) {
    return href
      ? `<a class="message-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon(iconName)}${label}</a>`
      : `<span class="message-link">${icon(iconName)}${label}</span>`;
  }

  root.insertAdjacentHTML('beforeend', `<dialog class="sheet message-sheet" id="message-dialog"><div class="sheet-inner">
    <div class="sheet-title"><h2>WhatsApp follow-up</h2><button type="button" class="icon-button" id="close-message" aria-label="Close">${icon('close')}</button></div>
    <p class="message-recipient"><strong>${esc(person.name)}</strong><span>${esc(recipient.number)}</span></p>
    <div class="message-preview"><p>${esc(greeting)}</p>
      <div class="template-buttons">
      ${templateButton('Schedule a meeting', 'calendar', settings?.calendly)}
      ${templateButton('Download browser', 'download', settings?.download)}
      </div>
    </div>
    ${ready ? `<label class="message-consent"><input type="checkbox" id="message-consent">This person agreed to receive a WhatsApp follow-up.</label>` : ''}
    <p id="message-status" class="status" role="status" ${ready ? 'hidden' : ''}>${ready ? '' : 'The WhatsApp template is not configured yet.'}</p>
    ${ready ? `<button id="send-message" type="button" class="button primary full" disabled>${icon('whatsapp')} ${saved ? 'Send WhatsApp' : 'Save and send'}</button>` : ''}
  </div></dialog>`);
  const dialog = root.querySelector('#message-dialog');
  const close = dialog.querySelector('#close-message');
  const status = dialog.querySelector('#message-status');
  const send = dialog.querySelector('#send-message');
  const consent = dialog.querySelector('#message-consent');
  let pending = false;
  dialog.addEventListener('close', () => {
    dialog.remove();
    afterClose?.();
  }, { once: true });
  close.addEventListener('click', () => { if (!pending) dialog.close(); });
  dismissOnBackdrop(dialog, () => !pending);
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  consent?.addEventListener('change', () => { send.disabled = !consent.checked; });
  send?.addEventListener('click', async () => {
    if (pending || !consent.checked) return;
    pending = true;
    const done = busy(send, 'Sending…');
    close.disabled = true;
    consent.disabled = true;
    setStatus(status, '');
    let final = false;
    try {
      const contact = await getContact();
      if (!contact) return;
      const matching = contact.phones.find(phone => phone.type === 'mobile' && phone.e164 === recipient.e164);
      if (!matching) throw new Error('This number changed. Open the saved contact and verify it.');
      const result = await api('messages', {
        method: 'POST', body: { id: contact.id, phone: recipient.e164, consent: true }
      });
      final = true;
      setStatus(status, !(settings?.live ?? !config.demo) ? 'Demo follow-up recorded.' : result.duplicate ?
        '11za already accepted this follow-up.' : '11za accepted the follow-up.', 'success');
    } catch (error) {
      final = error.code === 'send_uncertain';
      setStatus(status, error.message);
    } finally {
      pending = false;
      done();
      close.disabled = false;
      consent.disabled = final;
      send.disabled = final;
    }
  });
  dialog.showModal();
}
