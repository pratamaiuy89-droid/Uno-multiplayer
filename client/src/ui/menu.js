import { h, avatarEl, AVATARS } from '../util.js';
import { getPrefs, setPrefs } from '../prefs.js';

export function buildMenu(S, A) {
  const p = getPrefs();
  const nameIn = h('input', { type: 'text', maxLength: 16, placeholder: 'Your nickname', value: p.name, 'aria-label': 'Nickname',
    oninput: () => setPrefs({ name: nameIn.value }) });
  const avBox = h('button', { class: 'avatar', type: 'button', 'aria-label': 'Change avatar', title: 'Change avatar', style: { '--s': '52px', '--h': String(p.avatar * 30) },
    onclick: () => { const i = (getPrefs().avatar + 1) % AVATARS.length; setPrefs({ avatar: i }); avBox.style.setProperty('--h', String(i * 30)); avBox.textContent = AVATARS[i]; } }, AVATARS[p.avatar]);
  const codeIn = h('input', { type: 'text', maxLength: 5, placeholder: 'CODE', 'aria-label': 'Room code', autocapitalize: 'characters', autocomplete: 'off',
    onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') join(); } });
  const join = () => A.join(codeIn.value);
  return h('main', { class: 'menu' }, h('div', { class: 'card-box' },
    h('h1', { class: 'logo-title' }, 'ColorClash'),
    h('p', { class: 'tagline' }, 'Match colors. Stack penalties. Beat your friends.'),
    h('div', { class: 'profile' }, avBox, nameIn),
    h('button', { class: 'btn primary big', type: 'button', onclick: () => A.findMatch() }, '🌐 Play Online'),
    h('button', { class: 'btn big', type: 'button', onclick: () => A.solo() }, '🤖 Play Solo vs Bots'),
    h('button', { class: 'btn green big', type: 'button', onclick: () => A.createRoom() }, '🔒 Create Private Room'),
    h('div', { class: 'join-row' }, codeIn, h('button', { class: 'btn', type: 'button', onclick: join }, 'Join Room')),
    h('div', { class: 'menu-foot' },
      h('button', { class: 'btn', type: 'button', onclick: () => A.openHowTo() }, '❓ How to Play'),
      h('button', { class: 'btn', type: 'button', onclick: () => A.openSettings() }, '⚙️ Settings'))));
}
