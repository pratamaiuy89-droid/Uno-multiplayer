import { h, avatarEl } from '../util.js';
import { getPrefs } from '../prefs.js';

const OPTS = [
  ['stacking', 'Stack +2 / +4 penalties'],
  ['plus2OnPlus2', '+2 on +2', true], ['plus4OnPlus4', '+4 on +4', true], ['crossStack', '+2 and +4 on each other', true],
  ['strictWild4', '+4 only if no card of the current color'],
  ['drawThenPlay', 'May play the card you just drew'],
];

export function startBlocker(S) {
  const r = S.room;
  if (r.players.length < 2) return 'Add a bot or invite a friend to start';
  if (r.players.some((p) => !p.connected)) return 'Waiting for a player to reconnect';
  if (r.players.some((p) => !p.ready)) return 'Waiting for everyone to be ready';
  return null;
}

export function buildLobby(S, A) {
  const r = S.room; const me = r.players.find((p) => p.id === S.me); const amHost = r.hostId === S.me;

  const players = h('div', { class: 'plist' }, r.players.map((p) => h('div', { class: 'pl' },
    avatarEl(p.avatar), h('span', { class: 'nm' }, p.name, p.id === S.me ? ' (you)' : ''),
    p.host && h('span', { class: 'tag host' }, '👑 Host'),
    p.bot && h('span', { class: 'tag bot' }, '🤖 Bot'),
    !p.connected ? h('span', { class: 'tag off' }, 'offline') : (!r.isPublic && !p.bot && h('span', { class: `tag ${p.ready ? 'ok' : ''}` }, p.ready ? 'Ready' : 'Not ready')),
    amHost && p.id !== S.me && h('button', { class: 'btn small', type: 'button', 'aria-label': p.bot ? `Remove bot ${p.name}` : `Remove ${p.name}`, onclick: () => A.kick(p.id) }, '✕'))));
  for (let i = r.players.length; i < r.maxPlayers; i++) players.append(h('div', { class: 'pl', style: { opacity: '.45' } }, h('span', { class: 'avatar', style: { '--h': '0', '--s': '44px', background: '#fff2' } }, '…'), h('span', { class: 'nm' }, 'Waiting for player…')));

  const s = r.settings;
  const settingsPanel = h('div', { class: 'panel' }, h('h3', {}, 'Game rules'),
    OPTS.map(([key, label, sub]) => {
      const dis = !amHost || (sub && !s.stacking);
      return h('label', { class: 'opt' }, h('span', {}, (sub ? '↳ ' : '') + label),
        h('input', { class: 'switch', type: 'checkbox', checked: !!s[key], disabled: dis, onchange: (e) => A.setSettings({ [key]: e.target.checked }) }));
    }),
    h('label', { class: 'opt' }, h('span', {}, 'Starting cards'),
      h('select', { disabled: !amHost, onchange: (e) => A.setSettings({ startingHand: +e.target.value }) }, [5, 7, 10].map((n) => h('option', { value: n, selected: s.startingHand === n }, n)))),
    h('label', { class: 'opt' }, h('span', {}, 'Turn timer'),
      h('select', { disabled: !amHost, onchange: (e) => A.setSettings({ turnSeconds: +e.target.value }) }, [[0, 'Off'], [15, '15 s'], [30, '30 s'], [60, '60 s']].map(([v, l]) => h('option', { value: v, selected: s.turnSeconds === v }, l)))));

  const blocker = startBlocker(S);
  const publicBox = h('div', { class: 'panel' }, h('h3', {}, '🌐 Finding players…'),
    h('p', { class: 'hint countdown', dataset: { at: r.autoStartAt || '' } }, r.players.length < 2 ? 'Waiting for at least one more player' : 'Starting soon…'),
    h('p', { class: 'hint' }, 'Share the code to bring a friend in before it starts.'));

  return h('main', { class: 'lobby' },
    h('div', { class: 'tools' },
      h('button', { class: `pill${getPrefs().music ? '' : ' off'}`, type: 'button', 'aria-label': 'Toggle music', 'aria-pressed': String(!!getPrefs().music), title: 'Music (M)', onclick: () => A.toggleMusic() }, '🎵', h('span', { class: 'lbl' }, getPrefs().music ? ' On' : ' Off')),
      h('button', { class: 'pill', type: 'button', 'aria-label': 'Settings', onclick: () => A.openSettings() }, '⚙️')),
    h('div', { class: 'codebox' }, h('div', { class: 'lbl' }, r.isPublic ? 'Public match · room code' : 'Room code – share it with friends'),
      h('div', { class: 'code', 'aria-label': `Room code ${r.code.split('').join(' ')}` }, r.code),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { class: 'btn', type: 'button', onclick: () => A.copyCode() }, '📋 Copy Code'),
        h('button', { class: 'btn', type: 'button', onclick: () => A.copyLink() }, '🔗 Copy Invite Link'),
        navigator.share && h('button', { class: 'btn', type: 'button', onclick: () => A.share() }, '📤 Share'))),
    players,
    !r.isPublic && amHost && h('div', { class: 'panel' }, h('h3', {}, '🤖 Bots'),
      h('p', { class: 'hint', style: { textAlign: 'left' } }, 'Play without friends, or fill empty seats (up to 4 players).'),
      h('button', { class: 'btn', type: 'button', disabled: r.players.length >= r.maxPlayers, onclick: () => A.addBot() }, `➕ Add bot (${r.players.length}/${r.maxPlayers})`)),
    r.isPublic ? publicBox : settingsPanel,
    !r.isPublic && (amHost
      ? h('div', { class: 'panel' },
        h('button', { class: 'btn primary big', type: 'button', disabled: !!blocker, onclick: () => A.start() }, '▶ Start Game'),
        blocker && h('div', { class: 'hint' }, blocker))
      : h('div', { class: 'panel' },
        h('button', { class: `btn big ${me?.ready ? '' : 'green'}`, type: 'button', onclick: () => A.ready(!me?.ready) }, me?.ready ? '✋ Not ready' : '✅ I’m ready'),
        h('div', { class: 'hint' }, 'Waiting for the host to start'))),
    h('button', { class: 'btn danger', type: 'button', onclick: () => A.leave() }, 'Leave room'));
}
