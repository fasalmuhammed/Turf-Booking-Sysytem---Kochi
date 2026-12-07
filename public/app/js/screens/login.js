import { post } from '../api.js';
import { brandMark, busy, field, h, icon } from '../ui.js';

export function render(root, onSignedIn) {
  const username = h('input', { type: 'text', name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const password = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const reveal = h(
    'button',
    {
      class: 'icon-btn',
      type: 'button',
      'aria-label': 'Show password',
      onclick: () => {
        const show = password.type === 'password';
        password.type = show ? 'text' : 'password';
        reveal.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        reveal.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
      },
    },
    icon('eye'),
  );
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn block', type: 'submit' }, 'Sign in');

  const form = h(
    'form',
    {
      class: 'form',
      onsubmit: (e) => {
        e.preventDefault();
        error.hidden = true;
        busy(submit, async () => {
          try {
            await post('/auth/login', { username: username.value.trim(), password: password.value });
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            password.select();
            return;
          }
          await onSignedIn();
        });
      },
    },
    field('Username', username),
    field('Password', h('div', { class: 'pw' }, password, reveal)),
    error,
    submit,
    h('p', { class: 'muted small' }, 'Forgot your password? Ask your Cloudex administrator to reset it.'),
  );

  root.append(
    h(
      'div',
      { class: 'login' },
      h(
        'div',
        { class: 'login-top' },
        h(
          'div',
          { class: 'login-inner' },
          h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, brandMark()), 'Cloudex'),
          h('h1', null, 'Your turf, from your phone.'),
          h('p', null, 'Bookings come in on WhatsApp. Check payments, slots and today’s games here.'),
        ),
      ),
      h('main', { class: 'login-card' }, form),
    ),
  );
  username.focus();
}
