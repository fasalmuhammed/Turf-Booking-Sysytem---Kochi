// Development WhatsApp simulator: chat with the bot as a customer, through the
// same pipeline the Cloud API webhook uses. Requires the owner to be signed in.
import { get, post, setCsrf } from './api.js';
import { clear, h, icon, initials, sheet, toast } from './ui.js';

const root = document.getElementById('sim');
const saved = JSON.parse(localStorage.getItem('cx-sim') || '{}');
const who = { phone: saved.phone || '9876543210', name: saved.name || 'Rahul Sharma' };
let lastCount = -1;
let timer;
let business = 'Your turf';

/** Renders WhatsApp *bold*, _italic_ and ~strike~ as real nodes (never HTML). */
function waText(text) {
  const out = [];
  const re = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
  let last = 0;
  for (const m of String(text).matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const inner = m[0].slice(1, -1);
    out.push(h(m[0][0] === '*' ? 'b' : m[0][0] === '_' ? 'i' : 's', null, inner));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const time = (ms) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(ms));

async function boot() {
  try {
    const me = await get('/me');
    setCsrf(me.csrf);
    business = me.tenant.name;
    if (me.whatsappMode !== 'simulator') {
      root.append(h('div', { class: 'sim-empty' }, 'The simulator only works when WHATSAPP_MODE=mock. This server is connected to the real WhatsApp Cloud API.'));
      return;
    }
  } catch (err) {
    root.append(
      h(
        'div',
        { class: 'sim-empty' },
        err.status === 401 ? 'Sign in to the owner app first. The simulator chats with your business’s bot.' : err.message,
        h('br'),
        h('br'),
        h('a', { class: 'btn', href: '/app/' }, 'Open the owner app'),
      ),
    );
    return;
  }
  draw();
  poll();
}

let chat;
function draw() {
  clear(root);
  const phone = h('input', { type: 'tel', value: who.phone, 'aria-label': 'Customer phone', placeholder: 'Phone' });
  const name = h('input', { type: 'text', value: who.name, 'aria-label': 'Customer name', placeholder: 'Name' });
  const apply = () => {
    who.phone = phone.value.trim();
    who.name = name.value.trim();
    localStorage.setItem('cx-sim', JSON.stringify(who));
    lastCount = -1;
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
    const image = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.readAsDataURL(f);
    });
    try {
      await post('/sim/media', { phone: who.phone, name: who.name, image, caption: input.value.trim() });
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
      await post('/sim/send', { phone: who.phone, name: who.name, text, replyId });
    } catch (err) {
      toast(err.message, 'err');
    }
    poll();
  }
  draw.send = send;

  root.append(
    h(
      'header',
      { class: 'sim-head' },
      h(
        'div',
        { class: 'who' },
        h('span', { class: 'avatar' }, initials(business)),
        h('div', { class: 'grow' }, h('b', null, business), h('span', null, 'WhatsApp simulator · test mode')),
        h('a', { class: 'icon-btn', href: '/app/', 'aria-label': 'Owner app' }, icon('home')),
      ),
      h(
        'div',
        { class: 'sim-controls' },
        phone,
        name,
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: async () => {
              await post('/sim/reset', { phone: who.phone }).catch((err) => toast(err.message, 'err'));
              lastCount = -1;
              poll();
            },
          },
          icon('refresh', 'sm'),
          'Reset',
        ),
      ),
      h('p', { class: 'sim-note' }, 'You are the customer. Messages go through the real booking flow; watch the owner app update live.'),
    ),
    chat,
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
    const { messages } = await get(`/sim/messages?phone=${encodeURIComponent(who.phone)}`);
    if (messages.length !== lastCount) {
      lastCount = messages.length;
      render(messages);
    }
  } catch (err) {
    if (lastCount !== -2) toast(err.message, 'err');
    lastCount = -2;
  }
  timer = setTimeout(poll, 1500);
}

function render(messages) {
  const nodes = [];
  if (!messages.length) nodes.push(h('div', { class: 'sim-empty' }, 'Say “hi” to start booking.'));
  messages.forEach((m, i) => {
    const latest = i === messages.length - 1 || messages.slice(i + 1).every((x) => x.dir === 'out');
    if (m.dir === 'in') {
      nodes.push(h('div', { class: 'bubble in' }, m.media ? h('i', null, '📎 ') : null, m.text, h('span', { class: 'at' }, time(m.at))));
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
          h(
            'div',
            { class: 'bubble out' },
            msg.header ? h('div', { class: 'hdr' }, msg.header) : null,
            waText(msg.body),
            msg.footer ? h('div', { class: 'ftr' }, msg.footer) : null,
            at,
          ),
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
  const wrap = h('div', { class: 'wa-buttons' });
  if (msg.kind === 'buttons') {
    for (const b of msg.buttons) wrap.append(h('button', { type: 'button', onclick: () => draw.send(b.title, b.id) }, b.title));
  } else if (msg.kind === 'cta') {
    wrap.append(h('a', { href: msg.url, target: '_blank', rel: 'noopener' }, icon('send', 'sm'), msg.displayText));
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
                  h(
                    'div',
                    { class: 'list' },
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
                        h('span', { class: 'grow' }, h('span', { class: 'title' }, r.title), r.description ? h('span', { class: 'meta' }, r.description) : null),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
        },
        icon('list', 'sm'),
        msg.button,
      ),
    );
  }
  if (!latest) wrap.style.opacity = '0.7';
  return wrap;
}

boot();
