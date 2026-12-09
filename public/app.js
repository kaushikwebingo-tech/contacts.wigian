import * as queue from './queue.js';
import { api, artwork, brand, busy, dismissOnBackdrop, esc, focusHeading, icon, initials, setStatus } from './ui.js';

const root = document.querySelector('#app');
let config;
let staff;
let contacts = [];
let listState = 'loading';
let query = '';
let listScroll = 0;
let current = 'boot';
let dispose = () => {};
let change = 0;

function screen(name, markup, onLeave = () => {}) {
  if (current === 'list' && name !== 'list') listScroll = window.scrollY;
  dispose();
  dispose = onLeave;
  current = name;
  root.innerHTML = markup;
  if (name !== 'boot') {
    change++;
    window.scrollTo(0, 0);
    focusHeading(root);
  }
}

function login(message = '') {
  queue.stop();
  staff = null;
  contacts = [];
  query = '';
  screen('login', `<main class="login">
    <section class="login-hero">
      <div class="login-top">${brand}<span class="login-product">EVENT CONTACTS</span></div>
      <div class="login-art">${artwork}</div>
      <h1>Good to meet you<span>.</span></h1>
    </section>
    <section class="login-body">
      <div class="login-intro"><h2>Sign in to Webingo</h2><p>Use your mobile number to open your event contacts.</p></div>
      <form id="login-form">
        <label for="login-phone">Mobile number</label>
        <div class="phone-input">${icon('call')}<input type="tel" id="login-phone" name="phone" autocomplete="tel" placeholder="98765 43210" required maxlength="50"></div>
        <p id="login-error" class="status" role="status" hidden></p>
        <button class="button primary full" type="submit">Continue</button>
      </form>
      ${config?.demo ? '<button id="demo-login" class="text-button demo-login" type="button">Try the demo</button>' : ''}
    </section>
  </main>`);
  listScroll = 0;
  const form = root.querySelector('#login-form');
  const demo = root.querySelector('#demo-login');
  const submit = form.querySelector('button');
  if (message) setStatus(root.querySelector('#login-error'), message);

  async function enter(useDemo) {
    const active = useDemo ? demo : submit;
    const done = busy(active, 'Signing in…');
    if (useDemo) submit.disabled = true;
    else if (demo) demo.disabled = true;
    setStatus(root.querySelector('#login-error'), '');
    try {
      ({ staff } = await api('session', {
        method: 'POST', body: useDemo ? { demo: true } : { phone: form.elements.phone.value }
      }));
      queue.start(staff.id);
      openList(true);
    } catch (error) {
      if (current === 'login') setStatus(root.querySelector('#login-error'), error.message);
    } finally {
      done();
      if (demo) demo.disabled = false;
      submit.disabled = false;
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    enter(false);
  });
  demo?.addEventListener('click', () => enter(true));
}

function listMarkup() {
  const normalize = value => String(value).normalize('NFKC').toLocaleLowerCase();
  const needle = normalize(query.trim());
  const digits = needle.replace(/\D/g, '');
  const visible = contacts.filter(contact => [contact.name, contact.role, contact.company,
    ...contact.phones.map(phone => phone.number)].some(value => normalize(value).includes(needle))
    || (digits && /^[+\d\s().-]+$/.test(needle) &&
      contact.phones.some(phone => phone.number.replace(/\D/g, '').includes(digits))));
  if (visible.length) {
    return `<ul class="contact-list">${visible.map(contact => {
      const tone = contact.name.codePointAt(0) % 4;
      return `<li><button type="button" class="contact-row" data-contact="${esc(contact.id)}">
        <span class="avatar tone-${tone}" aria-hidden="true">${esc(initials(contact.name))}</span>
        <span class="contact-text"><strong>${esc(contact.name)}</strong>
          <span>${esc([contact.role, contact.company].filter(Boolean).join(' · ') || contact.phones[0]?.number || '')}</span>
        </span>${icon('chevron')}
      </button></li>`;
    }).join('')}</ul>`;
  }
  if (listState === 'loading') {
    return '<div class="list-loading" role="status"><span class="spinner"></span> Loading contacts…</div>';
  }
  if (listState === 'error') {
    return '<div class="empty"><strong>Couldn’t load contacts</strong><p>Check your connection and try again.</p><button id="retry-list" class="button secondary" type="button">Try again</button></div>';
  }
  return `<div class="empty">${icon(needle ? 'search' : 'people')}<strong>${needle ? 'No matching contacts' : 'No contacts yet'}</strong>
    <p>${needle ? 'Search by a different name, company or number.' : 'Scan a business card to add your first contact.'}</p></div>`;
}

function updateList() {
  const list = root.querySelector('#contact-results');
  if (!list) return;
  root.querySelector('#contact-count').textContent = listState === 'ready' ? String(contacts.length) : '';
  list.innerHTML = listMarkup();
}

async function loadContacts() {
  const owner = staff;
  listState = 'loading';
  updateList();
  try {
    const result = await api('contacts');
    if (staff !== owner) return;
    contacts = result.contacts;
    listState = 'ready';
  } catch {
    if (staff !== owner) return;
    listState = 'error';
  }
  updateList();
}

let pendingUrls = [];
let leaveList = () => {};
let pendingRender = 0;

function pendingState(item) {
  if (queue.isReading(item.id)) return ['reading', '<span class="spinner"></span>Reading card…'];
  if (item.status === 'ready') return ['ready', 'Ready to review'];
  if (item.status === 'failed') return ['failed', 'Couldn’t read · tap to fix'];
  return ['waiting', navigator.onLine ? 'Waiting to read' : 'Waiting for connection'];
}

async function renderPending() {
  const version = ++pendingRender;
  const items = staff ? await queue.list(staff.id) : [];
  const holder = root.querySelector('#pending');
  if (version !== pendingRender || !holder || current !== 'list') return;
  const urls = items.map(item => URL.createObjectURL(item.front));
  pendingUrls.forEach(url => URL.revokeObjectURL(url));
  pendingUrls = urls;
  holder.hidden = !items.length;
  holder.innerHTML = items.length ? `<div class="list-heading"><h2>To review <span class="count">${items.length}</span></h2>
    <span class="pending-note">Saved on this phone</span></div>
    <ul class="pending-list">${items.map((item, index) => {
      const [kind, label] = pendingState(item);
      const contact = item.draft?.contact ?? item.contact ?? {};
      const title = contact.name || contact.company || 'New card';
      return `<li class="pending-item"><button type="button" class="pending-row" data-pending="${esc(item.id)}">
        <img class="pending-thumb" src="${esc(urls[index])}" alt="">
        <span class="contact-text"><strong>${esc(title)}</strong>
          <span class="pending-state state-${kind}">${label}</span></span>
      </button><button type="button" class="pending-delete" data-delete="${esc(item.id)}" aria-label="Delete ${esc(title)}">${icon('trash')}</button></li>`;
    }).join('')}</ul>` : '';
}

let toastTimer;
// Delete straight away and offer Undo for a few seconds: quick at a busy event, safe against a slip.
async function deletePending(id) {
  const item = await queue.get(id);
  if (!item) return;
  await queue.remove(id);
  const toast = root.querySelector('.toast');
  if (!toast) return;
  clearTimeout(toastTimer);
  const name = (item.draft?.contact ?? item.contact)?.name;
  toast.innerHTML = `<span>${esc(name ? `${name} deleted` : 'Card deleted')}</span><button type="button" class="toast-action">Undo</button>`;
  toast.hidden = false;
  toast.querySelector('.toast-action').addEventListener('click', async () => {
    clearTimeout(toastTimer);
    toast.hidden = true;
    await queue.restore(item);
    queue.drain();
  }, { once: true });
  toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
}

function prefetch() {
  const load = () => Object.values(modules).forEach(loader => loader().catch(() => {}));
  if ('requestIdleCallback' in window) requestIdleCallback(load, { timeout: 2500 });
  else setTimeout(load, 1200);
}

function openList(refresh = false, notice = '') {
  screen('list', `<header class="home-header">${brand}
    <button id="profile" class="profile-avatar" type="button" aria-label="Account for ${esc(staff.name)}">${esc(initials(staff.name))}</button></header>
  <main class="home">
    <section class="scan-hero">
      ${artwork}
      <div class="scan-content">
        <h1>Scan a card</h1>
        <p>Snap it now, review the details later.</p>
      </div>
      <button class="button scan-cta" id="scan-card" type="button">${icon('scan')} Scan card</button>
    </section>
    <section id="pending" class="pending" hidden></section>
    <div class="list-heading"><h2>Attendees <span id="contact-count" class="count"></span></h2></div>
    <label class="search-field">${icon('search')}<input id="search" type="search" aria-label="Search attendees" placeholder="Search name, company or number" value="${esc(query)}"></label>
    <div id="contact-results" aria-live="polite"></div>
    <p class="toast" role="status" ${notice ? '' : 'hidden'}>${esc(notice)}</p>
  </main>
  <dialog id="account-dialog" class="sheet"><div class="sheet-inner">
    <div class="sheet-title"><h2>Your account</h2><button class="icon-button" id="close-account" type="button" aria-label="Close">${icon('close')}</button></div>
    <p class="account-name"><strong>${esc(staff.name)}</strong><br>${esc(staff.phone)}</p>
  </div></dialog>`, () => leaveList());
  const dialog = root.querySelector('#account-dialog');
  root.querySelector('#profile').addEventListener('click', () => dialog.showModal());
  root.querySelector('#close-account').addEventListener('click', () => dialog.close());
  dismissOnBackdrop(dialog);
  if (notice) {
    const toast = root.querySelector('.toast');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
  }
  root.querySelector('#search').addEventListener('input', event => {
    query = event.target.value;
    updateList();
  });
  root.querySelector('#contact-results').addEventListener('click', event => {
    if (event.target.closest('#retry-list')) return loadContacts();
    const id = event.target.closest('[data-contact]')?.dataset.contact;
    if (id) openModule('contact', { contact: contacts.find(contact => contact.id === id) });
  });
  const scan = root.querySelector('#scan-card');
  scan.addEventListener('click', () => openModule('capture', {}, scan));
  root.querySelector('#pending').addEventListener('click', async event => {
    const remove = event.target.closest('[data-delete]');
    if (remove) return deletePending(remove.dataset.delete);
    const id = event.target.closest('[data-pending]')?.dataset.pending;
    if (id) openModule('editor', { queueId: id });
  });
  const pendingVersion = change;
  const unsubscribe = queue.subscribe(() => { if (pendingVersion === change) renderPending(); });
  const stopPending = () => {
    unsubscribe();
    pendingUrls.forEach(url => URL.revokeObjectURL(url));
    pendingUrls = [];
  };
  window.addEventListener('online', renderPending);
  window.addEventListener('offline', renderPending);
  leaveList = () => {
    stopPending();
    window.removeEventListener('online', renderPending);
    window.removeEventListener('offline', renderPending);
  };
  renderPending();
  queue.drain();
  prefetch();
  if (refresh) loadContacts();
  else {
    updateList();
    if (!notice) window.scrollTo(0, listScroll);
  }
}

const modules = {
  capture: () => import('./capture.js'),
  editor: () => import('./editor.js'),
  contact: () => import('./contact.js'),
  voice: () => import('./voice.js')
};

async function openModule(name, options, trigger) {
  const version = change;
  const done = trigger ? busy(trigger, 'Opening…') : () => {};
  try {
    const module = await modules[name]();
    if (version !== change) return;
    await module.open({
      root, screen, back: notice => openList(false, notice), config, staff, options,
      current: () => version === change,
      review: queueId => openModule('editor', { queueId }),
      capture: data => openModule('capture', data),
      detail: (contact, notice) => openModule('contact', { contact, notice }),
      saved: contact => {
        query = '';
        listScroll = 0;
        contacts = [contact, ...contacts.filter(item => item.id !== contact.id)];
        listState = 'ready';
      }
    });
  } catch {
    if (version === change) openList(false, 'Couldn’t open that screen. Try again.');
  } finally {
    done();
  }
}

window.addEventListener('session-expired', () => login('Your session ended. Sign in again to continue.'));

async function start() {
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) {
    screen('unsupported', `<main class="unsupported-inner">${brand}<h1>Open on your phone</h1><p>Webingo Event Contacts is built for mobile phones.</p></main>`);
    return;
  }
  try {
    config = await api('session');
    staff = config.staff;
    if (staff) {
      queue.start(staff.id);
      openList(true);
    }
    else login();
  } catch (error) {
    screen('error', `<main class="unsupported-inner">${brand}<h1>Couldn’t open Webingo</h1>
      <p>${esc(error.message)}</p><button class="button primary" id="boot-retry" type="button">Try again</button></main>`);
    root.querySelector('#boot-retry').addEventListener('click', start);
  }
}

start();
