// The WhatsApp-style chat the customer uses. Also embedded on the home page.
import { api, drawMessages, every, h } from '/lib.js';

export function mountPhone(root, id, { onChange } = {}) {
  const who = h('strong', {}, 'Dellivery');
  const line = h('span', {}, 'Connecting');
  const messages = h('div', { class: 'msgs', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const input = h('input', { type: 'text', 'aria-label': 'Your message', placeholder: 'Message', maxlength: 1000, autocomplete: 'off' });
  const button = h('button', { type: 'submit' }, 'Send');
  const form = h('form', { class: 'say', onsubmit: submit }, input, button);
  root.replaceChildren(h('div', { class: 'phone-head' }, h('div', { class: 'face', 'aria-hidden': 'true' }, 'D'), h('div', {}, who, line)), messages, form);
  let current = [];

  function draw(chat) {
    current = chat.messages;
    line.textContent = chat.closed ? 'Messages stopped' : chat.human ? `${chat.human} from the desk is with you` : `About your ${chat.brand} order`;
    drawMessages(messages, chat.messages, (m) => (m.from === 'customer' ? 'mine' : m.from));
    onChange?.(chat);
  }

  async function refresh() {
    try {
      draw(await api(`/api/chat/${id}`));
    } catch (error) {
      if (error.status === 404) {
        line.textContent = error.message;
        input.disabled = button.disabled = true;
      }
    }
  }

  async function submit(event) {
    event?.preventDefault();
    const text = input.value.trim();
    if (!text || button.disabled) return;
    input.value = '';
    button.disabled = true;
    delete messages.dataset.stamp;
    drawMessages(messages, [...current, { from: 'customer', text, at: Date.now() }], (m) => (m.from === 'customer' ? 'mine' : m.from));
    messages.append(h('div', { class: 'typing' }, 'typing…'));
    messages.scrollTop = messages.scrollHeight;
    try {
      const chat = await api(`/api/chat/${id}/messages`, { text });
      delete messages.dataset.stamp;
      draw(chat);
    } catch (error) {
      messages.querySelector('.typing')?.remove();
      messages.append(h('div', { class: 'notice', role: 'alert' }, `Not sent: ${error.message}`));
      input.value = text;
    } finally {
      button.disabled = false;
      input.focus({ preventScroll: true });
    }
  }

  refresh();
  every(3000, () => !button.disabled && refresh());
  return { fill: (text) => { input.value = text; input.focus({ preventScroll: true }); }, refresh };
}
