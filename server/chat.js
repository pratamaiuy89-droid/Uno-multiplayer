// Per-room chat: sanitising, rate limiting, spam control, profanity masking,
// quick messages and player reports. Transport-agnostic.

export const QUICK_MESSAGES = {
  gl: 'Good luck! 🍀', gg: 'Good game!', nice: 'Nice move!', oops: 'Oops!',
  hurry: 'Hurry up! ⏰', wow: 'Wow! 😮', thanks: 'Thanks!', uno: 'UNO!',
};

export const REPORT_REASONS = ['spam', 'abuse', 'inappropriate', 'other'];

// Deliberately short starter list. Extend with BLOCKLIST_WORDS (comma separated) in production,
// and review it per language you want to support.
const BASE_BLOCKLIST = ['fuck', 'shit', 'bitch', 'asshole', 'cunt', 'dick', 'bastard', 'slut', 'whore', 'porn'];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

export function makeFilter(extra = []) {
  const words = new Set([...BASE_BLOCKLIST, ...extra].map((w) => w.toLowerCase().trim()).filter(Boolean));
  const norm = (t) => t.toLowerCase().replace(/[01345$@!7]/g, (c) => LEET[c]).replace(/[^a-z]/g, '').replace(/(.)\1{2,}/g, '$1$1');
  return (text) =>
    text.split(/(\s+)/).map((tok) => {
      if (!tok.trim()) return tok;
      const n = norm(tok);
      const hit = words.has(n) || words.has(n.replace(/(.)\1/g, '$1'));
      return hit ? '*'.repeat(tok.replace(/[^\p{L}\p{N}]/gu, '').length || tok.length) : tok;
    }).join('');
}

export class Chat {
  constructor({ now = Date.now, extraBlocked = [], onReport = () => {} } = {}) {
    this.now = now;
    this.filter = makeFilter(extraBlocked);
    this.onReport = onReport;
    this.limits = { maxLen: 200, burst: 5, windowMs: 8000, minGapMs: 500, dupMs: 5000, strikesToMute: 3, strikeMuteMs: 30000, reportsToMute: 3, reportMuteMs: 5 * 60000, history: 100 };
    this.history = [];
    this.nextId = 1;
    this.stats = new Map(); // playerId -> { times:[], last, lastText, lastTextAt, strikes, mutedUntil }
    this.reports = new Map(); // messageId -> Set(reporterId)
    this.reportCount = new Map(); // authorId -> Set(reporterId) distinct
  }

  #s(id) {
    if (!this.stats.has(id)) this.stats.set(id, { times: [], last: -Infinity, lastText: '', lastTextAt: -Infinity, strikes: 0, mutedUntil: 0 });
    return this.stats.get(id);
  }

  #push(m) {
    this.history.push(m);
    if (this.history.length > this.limits.history) this.history.shift();
    return m;
  }

  isMuted(id) { return this.#s(id).mutedUntil > this.now(); }

  system(text) {
    return this.#push({ id: this.nextId++, at: this.now(), system: true, text });
  }

  static clean(text) {
    return String(text ?? '')
      .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  #strike(st, now, error) {
    st.strikes++;
    if (st.strikes >= this.limits.strikesToMute) {
      st.mutedUntil = now + this.limits.strikeMuteMs;
      st.strikes = 0;
      return { ok: false, error: 'MUTED', retryMs: this.limits.strikeMuteMs };
    }
    return { ok: false, error };
  }

  post(player, rawText, { quick = null } = {}) {
    const now = this.now();
    const st = this.#s(player.id);
    if (st.mutedUntil > now) return { ok: false, error: 'MUTED', retryMs: st.mutedUntil - now };

    let text;
    if (quick) {
      if (!QUICK_MESSAGES[quick]) return { ok: false, error: 'BAD_QUICK_MESSAGE' };
      text = QUICK_MESSAGES[quick];
    } else {
      text = Chat.clean(rawText);
      if (!text) return { ok: false, error: 'EMPTY' };
      if (text.length > this.limits.maxLen) return { ok: false, error: 'TOO_LONG' };
    }

    st.times = st.times.filter((t) => now - t < this.limits.windowMs);
    if (now - st.last < this.limits.minGapMs || st.times.length >= this.limits.burst) return this.#strike(st, now, 'RATE_LIMITED');
    if (!quick && text === st.lastText && now - st.lastTextAt < this.limits.dupMs) return this.#strike(st, now, 'DUPLICATE');

    st.times.push(now); st.last = now; st.lastText = text; st.lastTextAt = now;
    const message = this.#push({
      id: this.nextId++, at: now, playerId: player.id, name: player.name,
      text: quick ? text : this.filter(text), quick: !!quick,
    });
    return { ok: true, message };
  }

  report(reporterId, messageId, reason = 'other') {
    const m = this.history.find((x) => x.id === messageId);
    if (!m || m.system) return { ok: false, error: 'NO_SUCH_MESSAGE' };
    if (m.playerId === reporterId) return { ok: false, error: 'CANNOT_REPORT_SELF' };
    if (!REPORT_REASONS.includes(reason)) reason = 'other';
    const seen = this.reports.get(messageId) ?? new Set();
    if (seen.has(reporterId)) return { ok: false, error: 'ALREADY_REPORTED' };
    seen.add(reporterId); this.reports.set(messageId, seen);

    const distinct = this.reportCount.get(m.playerId) ?? new Set();
    distinct.add(reporterId); this.reportCount.set(m.playerId, distinct);
    this.onReport({ reporterId, targetId: m.playerId, messageId, text: m.text, reason, at: this.now() });

    let muted = false;
    if (distinct.size >= this.limits.reportsToMute) {
      this.#s(m.playerId).mutedUntil = this.now() + this.limits.reportMuteMs;
      this.reportCount.delete(m.playerId);
      muted = true;
    }
    return { ok: true, muted, targetId: m.playerId };
  }
}
