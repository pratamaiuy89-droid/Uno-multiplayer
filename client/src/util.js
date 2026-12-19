// Tiny DOM helpers. Always uses textContent/text nodes: never innerHTML with user data.
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) e.style.setProperty(sk, sv); else e.style[sk] = sv; } }
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in e && !k.includes('-')) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
};

export function toast(msg, ms = 2800) {
  const box = document.getElementById('toasts');
  const t = h('div', { class: 'toast' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
  while (box.children.length > 3) box.firstChild.remove();
}

export function modal(title, body, buttons = [{ label: 'Close' }]) {
  const prev = document.activeElement;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); prev?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', onclick: (e) => e.target === ov && close() },
    h('div', { class: 'dialog' }, title && h('h2', {}, title), body,
      h('div', { class: 'row' }, buttons.map((b) => h('button', { class: `btn ${b.cls || ''}`, onclick: () => { b.onClick?.(); close(); } }, b.label)))));
  document.body.append(ov);
  document.addEventListener('keydown', onKey, true);
  ov.querySelector('button')?.focus();
  return close;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through (iframes may block it) */ }
  const ta = h('textarea', { value: text, style: { position: 'fixed', opacity: '0' } });
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove(); return ok;
}

export const AVATARS = ['🦊', '🐼', '🐯', '🐸', '🐙', '🦄', '🐵', '🐧', '🦉', '🐲', '🐳', '🦖'];
export const avatarEl = (i, size = 44) => h('span', { class: 'avatar', style: { '--h': String(i * 30), '--s': `${size}px` }, 'aria-hidden': 'true' }, AVATARS[i] ?? '🙂');
export const hueOf = (str = '') => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
