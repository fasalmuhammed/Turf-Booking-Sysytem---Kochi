// ClaudeX WhatsApp simulator: chat with the booking bot as a customer, through
// the same pipeline the Meta Cloud API webhook uses. Served by the backend at
// /simulator/ when WHATSAPP_MODE=simulator; needs no Meta account.
// Bookings and payments made here appear live in the owner app.

const API = '/api/simulator';
const params = new URLSearchParams(location.search);
const tenant = params.get('tenant') ?? '';
const root = document.getElementById('sim');
const saved = JSON.parse(localStorage.getItem('claudex-sim') || '{}');
const who = { phone: saved.phone || '9876543210', name: saved.name || 'Rahul Sharma' };
let lastSig = '';
let timer;
let business = 'Your turf';
let chat;

/* ------------------------------------------------------------- helpers */

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const PATHS = {
  send: 'M20 4 3.5 10.5l7 2.5 2.5 7ZM20 4l-9.5 9',
  image: 'M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2ZM4.5 16l4.5-4.5 4 4 2.5-2.5 4 4M15 9.5h.01',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4',
  list: 'M8.5 6.5h12M8.5 12h12M8.5 17.5h12M4 6.5h.01M4 12h.01M4 17.5h.01',
  rupee: 'M7 5h10M7 9.5h10M10.5 5c5 0 5 9-1.5 9H7l8 6',
  link: 'M10 14a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11.5 6M14 10a4.5 4.5 0 0 0-6.4 0L5 12.6A4.5 4.5 0 0 0 11.4 19l1.1-1',
  close: 'M6 6l12 12M18 6 6 18',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ic');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}

let toastTimer;
function toast(message, kind = '') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

async function api(method, path, body) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API}${path}${tenant ? `${sep}tenant=${encodeURIComponent(tenant)}` : ''}`;
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

/** Renders WhatsApp *bold*, _italic_ and ~strike~ as real nodes (never HTML). */
function waText(text) {
  const out = [];
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
  let last = 0;
  for (const m of String(text).matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h(m[0][0] === '*' ? 'b' : m[0][0] === '_' ? 'i' : 's', null, m[0].slice(1, -1)));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const time = (ms) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(ms));
const initials = (s) =>
  s
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

/** Bottom sheet listing a WhatsApp list message's rows. */
function sheet(title, build) {
  const dialog = h('dialog', { class: 'sheet', 'aria-label': title });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.append(
    h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close'))),
    build(close),
  );
  dialog.addEventListener('cancel', close);
  dialog.addEventListener('click', (e) => e.target === dialog && close());
  document.body.append(dialog);
  dialog.showModal();
}

/* ---------------------------------------------------------------- boot */

async function boot() {
  try {
    const info = await api('GET', '');
    business = info.business;
    document.title = `${business} · WhatsApp simulator`;
  } catch (err) {
    root.append(
      h(
        'div',
        { class: 'sim-empty' },
        err.status === 404 ? 'The simulator is off. Start the backend with WHATSAPP_MODE=simulator to use it.' : `Can't reach the backend: ${err.message}`,
      ),
    );
    return;
  }
  draw();
  poll();
}

function draw() {
  root.replaceChildren();
  const phone = h('input', { type: 'tel', value: who.phone, 'aria-label': 'Customer phone number', placeholder: 'Phone', inputmode: 'tel' });
  const name = h('input', { type: 'text', value: who.name, 'aria-label': 'Customer name', placeholder: 'Name' });
  const apply = () => {
    who.phone = phone.value.trim();
    who.name = name.value.trim();
    localStorage.setItem('claudex-sim', JSON.stringify(who));
    lastSig = '';
    poll();
  };
  phone.addEventListener('change', apply);
  name.addEventListener('change', apply);

  chat = h('div', { class: 'chat', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { rows: '1', placeholder: 'Type a message', 'aria-label': 'Message' });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', id: 'sim-file' });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    const image = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(f);
    });
    try {
      await api('POST', '/media', { phone: who.phone, name: who.name, image, caption: input.value.trim() });
      input.value = '';
      poll();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  async function send(text = input.value.trim(), replyId = '') {
    if (!text && !replyId) return;
    if (!replyId) input.value = '';
    try {
      await api('POST', '/send', { phone: who.phone, name: who.name, text, replyId });
    } catch (err) {
      toast(err.message, 'err');
    }
    poll();
  }
  draw.send = send;

  const payDemo = async () => {
    try {
      const r = await api('POST', '/pay', { phone: who.phone, name: who.name });
      toast(r.recorded ? `Demo payment sent (UPI ref ${r.reference}). No real money moved. Verify it in the owner app.` : 'No booking is waiting for payment. Book a slot first.', r.recorded ? '' : 'err');
    } catch (err) {
      toast(err.message, 'err');
    }
    poll();
  };

  root.append(
    h(
      'header',
      { class: 'sim-head' },
      h(
        'div',
        { class: 'who' },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(business)),
        h('div', { class: 'grow' }, h('b', null, business), h('span', null, 'WhatsApp simulator · test mode, no real messages')),
      ),
      h(
        'div',
        { class: 'sim-controls' },
        phone,
        name,
        h(
          'button',
          {
            class: 'btn ghost',
            type: 'button',
            onclick: async () => {
              await api('POST', '/reset', { phone: who.phone }).catch((err) => toast(err.message, 'err'));
              lastSig = '';
              poll();
            },
          },
          icon('refresh'),
          'Reset',
        ),
      ),
      h('p', { class: 'sim-note' }, 'You are the customer. Messages run through the real booking flow, and the owner app updates live.'),
    ),
    chat,
    h(
      'div',
      { class: 'demo-pay' },
      h('span', null, 'Demo payment (not real money)'),
      h('button', { class: 'btn small', type: 'button', onclick: payDemo }, icon('rupee'), 'Simulate payment'),
    ),
    h(
      'div',
      { class: 'composer' },
      h('label', { class: 'icon-btn', for: 'sim-file', 'aria-label': 'Send a payment screenshot', title: 'Send a payment screenshot' }, icon('image')),
      file,
      input,
      h('button', { class: 'icon-btn send', type: 'button', 'aria-label': 'Send', onclick: () => send() }, icon('send')),
    ),
  );
  input.focus();
}

async function poll() {
  clearTimeout(timer);
  try {
    const { messages } = await api('GET', `/messages?phone=${encodeURIComponent(who.phone)}`);
    const sig = `${messages.length}:${messages.at(-1)?.at ?? 0}`;
    if (sig !== lastSig) {
      lastSig = sig;
      render(messages);
    }
  } catch (err) {
    if (lastSig !== 'error') toast(err.message, 'err');
    lastSig = 'error';
  }
  timer = setTimeout(poll, document.hidden ? 5000 : 1200);
}

function render(messages) {
  const nodes = [];
  if (!messages.length) nodes.push(h('div', { class: 'sim-empty' }, 'Say “hi” to start booking.'));
  messages.forEach((m, i) => {
    const latest = messages.slice(i + 1).every((x) => x.dir === 'out');
    if (m.dir === 'in') {
      nodes.push(h('div', { class: 'bubble in' }, m.media ? '📎 ' : null, m.text, h('span', { class: 'at' }, time(m.at))));
      return;
    }
    const msg = m.msg;
    const at = h('span', { class: 'at' }, time(m.at));
    switch (msg.kind) {
      case 'text':
        nodes.push(h('div', { class: 'bubble out' }, waText(msg.text), at));
        break;
      case 'image':
        nodes.push(h('div', { class: 'bubble out' }, h('img', { src: msg.url, alt: msg.caption || 'Image' }), msg.caption ? waText(msg.caption) : null, at));
        break;
      case 'template':
        nodes.push(h('div', { class: 'bubble out' }, h('div', { class: 'tpl' }, `Template · ${msg.name}`), waText(msg.fallbackText), at));
        break;
      case 'buttons':
      case 'list':
      case 'cta':
        nodes.push(
          h('div', { class: 'bubble out' }, msg.header ? h('div', { class: 'hdr' }, msg.header) : null, waText(msg.body), msg.footer ? h('div', { class: 'ftr' }, msg.footer) : null, at),
        );
        nodes.push(actions(msg, latest));
        break;
      default:
        nodes.push(h('div', { class: 'bubble out' }, JSON.stringify(msg), at));
    }
  });
  chat.replaceChildren(...nodes);
  chat.scrollTop = chat.scrollHeight;
}

function actions(msg, latest) {
  const wrap = h('div', { class: ['wa-buttons', !latest && 'old'] });
  if (msg.kind === 'buttons') {
    for (const b of msg.buttons) wrap.append(h('button', { type: 'button', onclick: () => draw.send(b.title, b.id) }, b.title));
  } else if (msg.kind === 'cta') {
    wrap.append(h('a', { href: msg.url, target: '_blank', rel: 'noopener' }, icon('link'), msg.displayText));
  } else if (msg.kind === 'list') {
    wrap.append(
      h(
        'button',
        {
          type: 'button',
          onclick: () =>
            sheet(msg.button, (close) =>
              h(
                'div',
                { class: 'list-rows' },
                msg.sections.map((s) => [
                  s.title ? h('h3', null, s.title) : null,
                  s.rows.map((r) =>
                    h(
                      'button',
                      {
                        class: 'row',
                        type: 'button',
                        onclick: () => {
                          close();
                          draw.send(r.title, r.id);
                        },
                      },
                      h('span', { class: 'title' }, r.title),
                      r.description ? h('span', { class: 'meta' }, r.description) : null,
                    ),
                  ),
                ]),
              ),
            ),
        },
        icon('list'),
        msg.button,
      ),
    );
  }
  return wrap;
}

boot();
