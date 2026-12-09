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
        <div class="phone-input">${icon('call')}<input type="tel" id="login-phone" name="phone" autocomplete="tel" placeholder="+91 98765 43210" required maxlength="50"></div>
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

function openList(refresh = false, notice = '') {
  screen('list', `<header class="home-header">${brand}
    <button id="profile" class="profile-avatar" type="button" aria-label="Account for ${esc(staff.name)}">${esc(initials(staff.name))}</button></header>
  <main class="home">
    <div class="page-heading">
      <p class="event-name">${icon('calendar')}${esc(staff.event || 'Webingo Events')}${config.demo ? '<span class="demo-chip">Demo</span>' : ''}</p>
      <h1>Event contacts</h1>
    </div>
    <section class="scan-hero">
      ${artwork}
      <div class="scan-content"><h2>Scan a business card</h2><p>Add a contact from a card.</p>
      <button class="button primary" id="scan-card" type="button">${icon('scan')} Scan card</button></div>
    </section>
    <div class="list-heading"><h2>Attendees <span id="contact-count" class="count"></span></h2></div>
    <label class="search-field">${icon('search')}<input id="search" type="search" aria-label="Search attendees" placeholder="Search name, company or number" value="${esc(query)}"></label>
    <div id="contact-results" aria-live="polite"></div>
    <p class="toast" role="status" ${notice ? '' : 'hidden'}>${esc(notice)}</p>
  </main>
  <dialog id="account-dialog" class="sheet"><div class="sheet-inner">
    <div class="sheet-title"><h2>Your account</h2><button class="icon-button" id="close-account" type="button" aria-label="Close">${icon('close')}</button></div>
    <p class="account-name"><strong>${esc(staff.name)}</strong><br>${esc(staff.phone)}</p>
  </div></dialog>`);
  const dialog = root.querySelector('#account-dialog');
  root.querySelector('#profile').addEventListener('click', () => dialog.showModal());
  root.querySelector('#close-account').addEventListener('click', () => dialog.close());
  dismissOnBackdrop(dialog);
  if (notice) {
    const toast = root.querySelector('.toast');
    setTimeout(() => { toast.hidden = true; }, 3200);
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
  if (refresh) loadContacts();
  else {
    updateList();
    if (!notice) window.scrollTo(0, listScroll);
  }
}

const modules = {
  capture: () => import('./capture.js'),
  editor: () => import('./editor.js'),
  contact: () => import('./contact.js')
};

async function openModule(name, options, trigger) {
  const version = change;
  const done = trigger ? busy(trigger, 'Opening…') : () => {};
  try {
    const module = await modules[name]();
    if (version !== change) return;
    module.open({
      root, screen, back: notice => openList(false, notice), config, staff, options,
      edit: data => openModule('editor', data),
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
    if (staff) openList(true);
    else login();
  } catch (error) {
    screen('error', `<main class="unsupported-inner">${brand}<h1>Couldn’t open Webingo</h1>
      <p>${esc(error.message)}</p><button class="button primary" id="boot-retry" type="button">Try again</button></main>`);
    root.querySelector('#boot-retry').addEventListener('click', start);
  }
}

start();
