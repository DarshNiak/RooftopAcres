// In-game chat (co-op): a 💬 button next to the emotes while the farm is online. Lines go through the
// phone running the farm to everyone on it (net/session.ts); a newcomer gets what was said lately, and each
// phone keeps the farm's last lines so the chat is still there next time. Not part of the farm's state.
import { colourFor } from '../account/profiles';
import { CHAT_MAX, chatText, type ChatMsg } from '../net/session';

/** Lines kept per farm on this phone. */
export const CHAT_KEEP = 100;
const KEY = 'ra.chat.';

/** Get / set a string (localStorage on the page; a Map in tests). */
export interface Kv { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** A farm's chat lines (oldest first), kept on this phone. */
export class ChatLog {
  readonly msgs: ChatMsg[] = [];
  constructor(private farmId: string, private kv: Kv | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    try {
      const a = JSON.parse(kv?.getItem(KEY + farmId) ?? '[]');
      if (Array.isArray(a)) for (const m of a) if (m && typeof m.by === 'string' && typeof m.at === 'number' && chatText(m.text)) this.msgs.push({ by: m.by, at: m.at, text: chatText(m.text)! });
    } catch { /* a broken copy: start afresh */ }
  }
  /** Add a line (in time order); false if it's already here (the same line heard twice). */
  add(m: ChatMsg): boolean {
    if (this.msgs.some(x => x.by === m.by && x.at === m.at && x.text === m.text)) return false;
    let i = this.msgs.length;
    while (i > 0 && this.msgs[i - 1].at > m.at) i--;
    this.msgs.splice(i, 0, m);
    if (this.msgs.length > CHAT_KEEP) this.msgs.splice(0, this.msgs.length - CHAT_KEEP);
    try { this.kv?.setItem(KEY + this.farmId, JSON.stringify(this.msgs)); } catch { /* storage full: still shown */ }
    return true;
  }
}

const h = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export class Chat {
  /** the 💬 button (goes in the HUD's tools, shown while the farm is online) */
  readonly btn = h('button', 'icon-btn chatbtn') as HTMLButtonElement;
  private badge = h('b', 'chatbadge');
  private root: HTMLElement | null = null;
  private list: HTMLElement | null = null;
  private unread = 0;
  private draft = '';

  constructor(private me: string, readonly log: ChatLog, private send: (text: string) => void, private parent: HTMLElement, private toast: (t: string) => void, private extra?: () => HTMLElement) {
    this.btn.type = 'button';
    this.btn.textContent = '💬';
    this.btn.append(this.badge);
    this.btn.setAttribute('aria-label', 'Chat');
    this.btn.addEventListener('pointerdown', e => e.stopPropagation());
    this.btn.addEventListener('click', e => { e.stopPropagation(); if (this.root) this.close(); else this.open(); });
    this.show(false);
    this.setUnread(0);
  }
  get isOpen() { return !!this.root; }
  /** Only while the farm is online (there's somebody to talk to). */
  show(on: boolean) { this.btn.style.display = on ? '' : 'none'; if (!on) this.close(); }

  /** A line arrived (ours too); `old`: said before we came. */
  receive(m: ChatMsg, old = false) {
    if (!this.log.add(m)) return;
    if (this.list) { this.redraw(); return; }
    if (old || m.by === this.me) return;
    this.setUnread(this.unread + 1);
    this.toast(`💬 ${m.by}: ${m.text.length > 60 ? m.text.slice(0, 58) + '…' : m.text}`);
  }

  open() {
    if (this.root) return;
    const root = h('div', 'sheet-backdrop open chat-sheet');
    const sheet = h('div', 'sheet');
    const head = h('div', 'card-head');
    const t = h('div');
    t.append(h('h2', '', '💬 Farm chat'), h('p', 'sub', 'Everyone on the farm sees this'));
    const x = h('button', 'icon-btn close', '✕') as HTMLButtonElement;
    x.type = 'button'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => this.close());
    head.append(t, x);
    const list = h('ul', 'chatlist');
    const form = h('form', 'chatform') as HTMLFormElement;
    const input = h('input') as HTMLInputElement;
    input.name = 'chat'; input.maxLength = CHAT_MAX; input.placeholder = 'Say something…'; input.autocomplete = 'off'; input.enterKeyHint = 'send';
    input.value = this.draft;
    input.addEventListener('input', () => { this.draft = input.value; });
    input.addEventListener('keydown', e => { if (e.key === 'Escape') this.close(); });
    const go = h('button', 'primary', 'Send') as HTMLButtonElement;
    go.type = 'submit';
    form.append(input, go);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const text = chatText(input.value);
      if (!text) return;
      this.send(text);
      input.value = ''; this.draft = '';
      input.focus();
    });
    sheet.append(head);
    if (this.extra) sheet.append(this.extra());
    sheet.append(list, form);
    root.append(sheet);
    const born = performance.now();
    root.addEventListener('click', e => { if (e.target === root && performance.now() - born > 350) this.close(); });
    root.addEventListener('pointerdown', e => e.stopPropagation());
    this.parent.append(root);
    this.root = root; this.list = list;
    this.redraw();
    this.setUnread(0);
    // a phone: don't throw the keyboard up over the chat until they tap the box
    if (matchMedia('(pointer: fine)').matches) input.focus();
  }
  close() { this.root?.remove(); this.root = null; this.list = null; }

  private redraw() {
    const list = this.list!;
    list.replaceChildren();
    if (!this.log.msgs.length) list.append(h('li', 'chatempty', 'Nothing said yet — say hello 👋'));
    let lastBy = '';
    for (const m of this.log.msgs) {
      const mine = m.by === this.me;
      const li = h('li', mine ? 'mine' : '');
      if (!mine && m.by !== lastBy) { const n = h('span', 'chatname', m.by); n.style.color = colourFor(m.by); li.append(n); }
      li.append(h('span', 'chattext', m.text), h('small', '', clock(m.at)));
      list.append(li);
      lastBy = m.by;
    }
    list.scrollTop = list.scrollHeight;
  }
  private setUnread(n: number) {
    this.unread = n;
    this.badge.textContent = n > 9 ? '9+' : String(n);
    this.badge.style.display = n ? '' : 'none';
  }
}
