// Chat panel: persistent across lobby and match. Uses textContent only (messages are untrusted).
import { h, hueOf, toast } from '../util.js';
import * as audio from '../audio.js';

const ERR = {
  RATE_LIMITED: 'Slow down a little!', DUPLICATE: "You just said that.", TOO_LONG: 'Message too long (200 max).',
  EMPTY: '', MUTED: 'You are muted for a moment.', OFFLINE: 'You are offline.', FLOOD: 'Too many actions, slow down.',
};
const REASONS = [['spam', 'Spam'], ['abuse', 'Abuse or harassment'], ['inappropriate', 'Inappropriate content']];

export function createChat(S, A) {
  const root = document.getElementById('chat-root');
  const list = h('ol', { class: 'msgs', 'aria-live': 'polite', 'aria-label': 'Chat messages' });
  const input = h('input', { type: 'text', maxLength: 200, placeholder: 'Say something nice…', enterKeyHint: 'send', autocomplete: 'off', 'aria-label': 'Chat message',
    onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') send(); else if (e.key === 'Escape') setOpen(false); } });
  const sendBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => send() }, 'Send');
  const quick = h('div', { class: 'quick', 'aria-label': 'Quick messages' });
  const badge = h('span', { class: 'badge hidden' }, '0');
  const toggle = h('button', { class: 'chat-toggle', type: 'button', 'aria-label': 'Toggle chat', 'aria-expanded': 'false', onclick: () => setOpen(!S.chatOpen) }, '💬', badge);
  const panel = h('section', { class: 'chat-panel hidden', 'aria-label': 'Chat' },
    h('header', {}, 'Chat', h('button', { type: 'button', 'aria-label': 'Close chat', onclick: () => setOpen(false) }, '✕')),
    list, quick, h('div', { class: 'compose' }, input, sendBtn));
  root.append(toggle, panel);

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    const r = await A.sendChat(text);
    if (!r.ok) { if (ERR[r.error] !== '') toast(ERR[r.error] || 'Message not sent'); if (r.error !== 'EMPTY') input.value = text; }
  }

  function msgEl(m) {
    if (m.system) return h('li', { class: 'msg sys', dataset: { id: m.id } }, m.text);
    const mine = m.playerId === S.me;
    return h('li', { class: `msg${mine ? ' mine' : ''}`, dataset: { id: m.id } },
      !mine && h('span', { class: 'who', style: { '--h': String(hueOf(m.playerId)) } }, m.name),
      m.text,
      !mine && h('button', { class: 'rep', type: 'button', title: 'Report', 'aria-label': `Report message from ${m.name}`, onclick: () => reportDialog(m) }, '⚑'));
  }
  function reportDialog(m) {
    A.reportDialog(m, REASONS);
  }
  function scroll() { list.scrollTop = list.scrollHeight; }

  function setOpen(open) {
    S.chatOpen = open;
    panel.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    if (open) { S.unread = 0; updateBadge(); scroll(); if (!matchMedia('(pointer:coarse)').matches) input.focus(); }
  }
  function updateBadge() { badge.textContent = S.unread > 9 ? '9+' : String(S.unread); badge.classList.toggle('hidden', S.unread === 0); }

  return {
    setHistory(msgs) { S.chat = msgs.slice(-100); list.replaceChildren(...S.chat.map(msgEl)); scroll(); },
    add(m) {
      S.chat.push(m); if (S.chat.length > 100) { S.chat.shift(); list.firstChild?.remove(); }
      const near = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
      list.append(msgEl(m)); if (near || m.playerId === S.me) scroll();
      if (m.system || m.playerId === S.me) return;
      audio.play('chat');
      if (!S.chatOpen) {
        S.unread++; updateBadge();
        toggle.classList.remove('ping'); void toggle.offsetWidth; toggle.classList.add('ping');
        toast(`💬 ${m.name}: ${m.text.length > 60 ? m.text.slice(0, 57) + '…' : m.text}`, 2600);
      }
    },
    // Show/hide for lobby+match, or when CrazyGames sets disableChat.
    sync() {
      const visible = !!S.room && !S.chatDisabled;
      root.classList.toggle('hidden', !visible);
      if (!visible) setOpen(false);
      const q = S.room?.quickMessages || {};
      quick.replaceChildren(...Object.entries(q).map(([id, text]) => h('button', { type: 'button', onclick: () => A.quick(id) }, text)));
    },
    setOpen, clear() { S.chat = []; S.unread = 0; list.replaceChildren(); updateBadge(); },
    isTyping: () => document.activeElement === input,
  };
}
