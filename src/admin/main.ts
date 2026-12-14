// Admin page (admin.html): every farmer and every farm in the cloud, read straight from Firestore.
// Separate from the game: its own login, kept under its own key so it never signs the game out.
// Nothing here is secret — the Firestore rules let only farmers with a document in admins/ list anything.
import { Cloud, type AdminFarm, type CloudUser } from '../net/cloud';
import { userId } from '../account/profiles';
import { VERSION } from '../config';
import { MACHINES } from '../data/machines';
import { CROPS } from '../data/crops';
import { GOODS, type GoodId } from '../data/goods';
import { SEASONS, seasonOf, type GameState } from '../sim/state';
import type { SaveBlob } from '../save/store';

/** localStorage under an "admin." prefix: the game's own online login is left alone */
const kv = {
  getItem: (k: string) => localStorage.getItem('admin.' + k),
  setItem: (k: string, v: string) => localStorage.setItem('admin.' + k, v),
  removeItem: (k: string) => localStorage.removeItem('admin.' + k),
};
const cloud = new Cloud(undefined, undefined, kv);
const root = document.getElementById('admin')!;

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ');
const HOUR = 3_600_000, DAY = 24 * HOUR;
function ago(t: number): string {
  if (!t) return '—';
  const d = Date.now() - t;
  if (d < 60_000) return 'just now';
  if (d < HOUR) return `${Math.floor(d / 60_000)} min ago`;
  if (d < DAY) return `${Math.floor(d / HOUR)} h ago`;
  if (d < 30 * DAY) return `${Math.floor(d / DAY)} d ago`;
  return new Date(t).toLocaleDateString();
}
const when = (t: number) => t ? new Date(t).toLocaleString() : '';
/** green: active in the last 15 min, amber: in the last day */
const dot = (t: number) => `<span class="dot ${t && Date.now() - t < 15 * 60_000 ? 'live' : t && Date.now() - t < DAY ? 'recent' : ''}"></span>`;
const STATE: Record<string, string> = { STUBBLE: 'stubble', CULTIVATED: 'cultivated', PLOUGHED: 'ploughed', SOWN: 'sown', GROW1: 'sprouting', GROW2: 'growing', GROW3: 'ripening', READY: 'ready to harvest', GRASS_SHORT: 'short grass', GRASS_MID: 'grass growing', GRASS_READY: 'grass ready' };
const gameDay = (day: number) => day ? `Day ${day} · ${SEASONS[seasonOf(day)]}` : '—';

const head = (right = '') => `<header><div><h1>🛠️ Rooftop Acres — Admin</h1><p class="sub">Farmers and farms in the cloud · page v${VERSION}</p></div>
  <div class="links"><a href="./">🎮 Game</a><a href="./progress.html">📊 Progress</a>${right}</div></header>`;

// ------------------------------------------------------------------ login
function showLogin(msg = '', err = false) {
  root.innerHTML = `${head()}<form class="panel login"><h2>Sign in</h2>
    <p class="sub">Your farmer name and PIN, as in the game. Only admins can see anything here.</p>
    <label>Farmer name<input name="name" autocomplete="username" required></label>
    <label>PIN<input name="pin" type="password" inputmode="numeric" autocomplete="current-password" required></label>
    <button class="btn primary" type="submit">Sign in</button>
    ${msg ? `<div class="msg ${err ? 'err' : ''}">${msg}</div>` : ''}</form>`;
  const form = root.querySelector('form')!;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const b = form.querySelector('button')!;
    b.disabled = true; b.textContent = 'Signing in…';
    const id = userId((form.elements.namedItem('name') as HTMLInputElement).value);
    const pin = (form.elements.namedItem('pin') as HTMLInputElement).value;
    // never create an account from here: an unknown name is just a wrong login
    const r = await cloud.signIn(id, pin, false);
    if (r === 'ok') return start();
    showLogin(r === 'wrong' ? 'Wrong name or PIN.' : 'Can’t reach the cloud — check the connection and try again.', true);
  });
}

async function start() {
  root.innerHTML = `${head()}<p class="empty">Checking…</p>`;
  if (!(await cloud.isAdmin())) {
    const me = cloud.user;
    cloud.signOut();
    return showLogin(`<b>${esc(me ?? '')}</b> is not an admin. In the Firebase console → Firestore → Data, add a document
      <code>admins/${esc(me ?? '')}</code> (any field), and publish the latest <code>firestore.rules</code>.`, true);
  }
  await load();
}

// ------------------------------------------------------------------ data
interface Farmer { name: string; user?: CloudUser; owns: AdminFarm[]; member: AdminFarm[]; active: number }
let farms: AdminFarm[] = [], farmers: Farmer[] = [], loadedAt = 0, query = '';
const sort = { farmers: { key: 'active', up: false }, farms: { key: 'savedAt', up: false } };
let openFarm = '';
const details = new Map<string, { blob: SaveBlob; bytes: number } | 'loading' | 'error'>();

async function load() {
  root.innerHTML = `${head()}<p class="empty">Loading farmers and farms…</p>`;
  let users: CloudUser[];
  try { [users, farms] = await Promise.all([cloud.allUsers(), cloud.allFarms()]); } catch (e) {
    root.innerHTML = `${head(signOutBtn())}<div class="msg err">Could not read the cloud: ${esc(String((e as Error).message ?? e))}.
      If this says “permission”, publish the latest <code>firestore.rules</code> in the Firebase console.</div>`;
    wireTop();
    return;
  }
  loadedAt = Date.now();
  // farmers: everyone who signed in online, plus anyone named on a farm (older builds kept no sign-in record)
  const by = new Map<string, Farmer>();
  const get = (n: string) => { let f = by.get(n); if (!f) by.set(n, f = { name: n, owns: [], member: [], active: 0 }); return f; };
  for (const u of users) get(u.name).user = u;
  for (const f of farms) {
    get(f.owner).owns.push(f);
    for (const m of f.members) if (m !== f.owner) get(m).member.push(f);
  }
  for (const f of by.values()) f.active = Math.max(f.user?.lastSeen ?? 0, ...[...f.owns, ...f.member].filter(x => x.revBy === f.name).map(x => x.savedAt));
  farmers = [...by.values()];
  render();
}

// ------------------------------------------------------------------ view
const signOutBtn = () => `<button data-refresh>↻ Refresh</button><button data-out>Sign out ${esc(cloud.user ?? '')}</button>`;
function wireTop() {
  root.querySelector('[data-out]')?.addEventListener('click', () => { cloud.signOut(); showLogin('Signed out.'); });
  root.querySelector('[data-refresh]')?.addEventListener('click', () => { details.clear(); void load(); });
}

function sorted<T>(rows: T[], s: { key: string; up: boolean }, val: (r: T, k: string) => string | number): T[] {
  return [...rows].sort((a, b) => {
    const x = val(a, s.key), y = val(b, s.key);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return s.up ? c : -c;
  });
}
const th = (table: 'farmers' | 'farms', key: string, label: string, num = false) =>
  `<th data-t="${table}" data-k="${key}" class="${num ? 'num ' : ''}${sort[table].key === key ? 'sorted' + (sort[table].up ? ' up' : '') : ''}">${label}</th>`;

function farmerVal(f: Farmer, k: string): string | number {
  switch (k) {
    case 'name': return f.name;
    case 'owns': return f.owns.length;
    case 'member': return f.member.length;
    case 'signIns': return f.user?.signIns ?? 0;
    case 'firstSeen': return f.user?.firstSeen ?? 0;
    case 'build': return f.user?.build ?? '';
    default: return f.active;
  }
}
function farmVal(f: AdminFarm, k: string): string | number {
  switch (k) {
    case 'name': return f.name.toLowerCase();
    case 'owner': return f.owner;
    case 'members': return f.members.length;
    case 'day': return f.day;
    case 'money': return f.money ?? -Infinity;
    case 'fields': return f.fields ?? -1;
    case 'machines': return f.machines ?? -1;
    case 'build': return f.build ?? '';
    default: return f.savedAt;
  }
}

function render() {
  const q = query.trim().toLowerCase();
  const fs = farmers.filter(f => !q || f.name.includes(q) || [...f.owns, ...f.member].some(x => x.name.toLowerCase().includes(q)));
  const fm = farms.filter(f => !q || f.name.toLowerCase().includes(q) || f.members.some(m => m.includes(q)) || (f.code ?? '').toLowerCase().includes(q) || f.farmId.includes(q));
  const now = Date.now();
  const tiles: [string | number, string][] = [
    [farmers.length, 'farmers'],
    [farmers.filter(f => now - f.active < DAY).length, 'active in the last day'],
    [farmers.filter(f => now - f.active < 7 * DAY).length, 'active this week'],
    [farms.length, 'farms online'],
    [farms.filter(f => now - f.savedAt < DAY).length, 'farms played today'],
    [farms.length ? Math.max(...farms.map(f => f.day)) : 0, 'furthest game day'],
  ];
  root.innerHTML = `${head(signOutBtn())}
    <div class="tiles">${tiles.map(([n, l]) => `<div class="panel tile"><b>${typeof n === 'number' ? fmt(n) : n}</b><span>${l}</span></div>`).join('')}</div>
    <div class="bar"><input type="search" placeholder="Search farmers, farms, codes…" value="${esc(query)}"><span class="when">Loaded ${ago(loadedAt)} · ● live now ● today</span></div>

    <h2>👩‍🌾 Farmers <small>${fs.length}${q ? ` of ${farmers.length}` : ''}</small></h2>
    <div class="panel tablewrap"><table><thead><tr>
      ${th('farmers', 'name', 'Farmer')}${th('farmers', 'active', 'Last active')}${th('farmers', 'owns', 'Owns', true)}${th('farmers', 'member', 'Helps on', true)}
      <th>Farms</th>${th('farmers', 'signIns', 'Sign-ins', true)}${th('farmers', 'firstSeen', 'First seen')}${th('farmers', 'build', 'Version')}
    </tr></thead><tbody>${sorted(fs, sort.farmers, farmerVal).map(f => `<tr>
      <td>${dot(f.active)}<b>${esc(f.name)}</b></td>
      <td title="${when(f.active)}">${ago(f.active)}</td>
      <td class="num">${f.owns.length}</td><td class="num">${f.member.length}</td>
      <td>${f.owns.map(x => `<span class="chip own">${esc(x.name)}</span>`).join('')}${f.member.map(x => `<span class="chip">${esc(x.name)}</span>`).join('')}</td>
      <td class="num">${f.user ? f.user.signIns : '<span class="muted">—</span>'}</td>
      <td title="${when(f.user?.firstSeen ?? 0)}">${f.user ? ago(f.user.firstSeen) : '<span class="muted">before v0.46</span>'}</td>
      <td>${esc(f.user?.build || '—')}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">No farmers</td></tr>'}</tbody></table></div>

    <h2>🚜 Farms <small>${fm.length}${q ? ` of ${farms.length}` : ''} · tap a farm for its details</small></h2>
    <div class="panel tablewrap"><table><thead><tr>
      ${th('farms', 'name', 'Farm')}<th>Code</th>${th('farms', 'owner', 'Owner')}${th('farms', 'members', 'Farmers', true)}${th('farms', 'day', 'Game day')}
      ${th('farms', 'money', 'Money', true)}${th('farms', 'fields', 'Fields', true)}${th('farms', 'machines', 'Machines', true)}${th('farms', 'savedAt', 'Last saved')}${th('farms', 'build', 'Version')}
    </tr></thead><tbody>${sorted(fm, sort.farms, farmVal).map(f => `<tr class="click ${openFarm === f.farmId ? 'open' : ''}" data-farm="${esc(f.farmId)}">
      <td>${dot(f.savedAt)}<b>${esc(f.name)}</b></td><td>${esc(f.code || '—')}</td><td>${esc(f.owner)}</td>
      <td class="num" title="${esc(f.members.join(', '))}">${f.members.length}</td><td>${gameDay(f.day)}</td>
      <td class="num">${f.money !== undefined ? '🪙 ' + fmt(f.money) : '—'}</td><td class="num">${f.fields ?? '—'}</td><td class="num">${f.machines ?? '—'}</td>
      <td title="${when(f.savedAt)}">${ago(f.savedAt)} <span class="muted">by ${esc(f.revBy)}</span></td><td>${esc(f.build || '—')}</td></tr>
      ${openFarm === f.farmId ? `<tr class="detail"><td colspan="10">${detailHtml(f)}</td></tr>` : ''}`).join('') || '<tr><td colspan="10" class="empty">No farms</td></tr>'}</tbody></table></div>
    <footer>Money, fields, machines and version appear once a farm has been saved by v0.46 or later. Farmers who last signed in before v0.46 show up through their farms.</footer>`;
  wireTop();
  const search = root.querySelector<HTMLInputElement>('.bar input')!;
  search.addEventListener('input', () => { query = search.value; const pos = search.selectionStart; render(); const s2 = root.querySelector<HTMLInputElement>('.bar input')!; s2.focus(); s2.setSelectionRange(pos, pos); });
  root.querySelectorAll<HTMLElement>('th[data-k]').forEach(h => h.addEventListener('click', () => {
    const s = sort[h.dataset.t as 'farmers' | 'farms'];
    if (s.key === h.dataset.k) s.up = !s.up; else { s.key = h.dataset.k!; s.up = h.dataset.k === 'name' || h.dataset.k === 'owner'; }
    render();
  }));
  root.querySelectorAll<HTMLElement>('tr[data-farm]').forEach(r => r.addEventListener('click', () => {
    const id = r.dataset.farm!;
    openFarm = openFarm === id ? '' : id;
    if (openFarm && !details.has(id)) {
      details.set(id, 'loading');
      cloud.farmData(id).then(d => { details.set(id, d ?? 'error'); render(); }, () => { details.set(id, 'error'); render(); });
    }
    render();
  }));
}

/** One farm opened up: its save, read from the cloud. */
function detailHtml(f: AdminFarm): string {
  const d = details.get(f.farmId);
  if (!d || d === 'loading') return '<p class="empty">Loading the save…</p>';
  if (d === 'error') return '<p class="empty">Could not load this farm’s save.</p>';
  const s: GameState = d.blob.state;
  const owned = s.fields.filter(x => x.owned);
  const fieldRows = owned.map(x => `<li>F${x.num} · ${Math.round(x.rect.w * x.rect.h / 100) / 100} ha · ${STATE[x.state] ?? x.state.toLowerCase()}${x.crop ? ' · ' + CROPS[x.crop].name.toLowerCase() : ''}${x.fertilised ? ' · 🧪' : ''}</li>`).join('');
  const machines = s.vehicles.filter(v => !MACHINES[v.model]?.npc);
  const silo = Object.entries(s.storage ?? {}).filter(([, l]) => (l ?? 0) >= 1).map(([g, l]) => `<li>${GOODS[g as GoodId]?.name ?? g}: ${fmt(l!)} L</li>`).join('');
  const kv = (rows: [string, string][]) => `<div class="kv">${rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('')}</div>`;
  return `<div class="dgrid">
    <div class="panel"><h3>📋 Farm</h3>${kv([
      ['Farm id', esc(f.farmId)], ['Join code', esc(s.netCode ?? '—')], ['Owner', esc(s.owner)], ['Farmers', esc(s.members.join(', ') || s.owner)],
      ['Game time', `${gameDay(s.clock.day)}`], ['Money', `🪙 ${fmt(s.money)}`], ['Save', `rev ${d.blob.rev} · ${fmt(d.bytes / 1024)} kB online · format ${s.formatVersion}`],
      ['Saved', `${when(d.blob.wallClockSavedAt)} by ${esc(d.blob.revBy)}`],
    ])}</div>
    <div class="panel"><h3>🌾 Fields (${owned.length})</h3><ul>${fieldRows || '<li class="muted">none</li>'}</ul></div>
    <div class="panel"><h3>🚜 Machines (${machines.length})</h3><ul>${machines.map(v => `<li>${esc(MACHINES[v.model]?.name ?? v.model)}${v.drive ? ` · driven by ${esc(v.drive.by)}` : ''}</li>`).join('') || '<li class="muted">none</li>'}</ul></div>
    <div class="panel"><h3>🏚️ Silo &amp; barn</h3><ul>${silo || '<li class="muted">empty</li>'}</ul>
      ${s.jobs.length ? `<h3 style="margin-top:10px">👷 Hired drivers working</h3><ul>${s.jobs.map(j => `<li>${j.kind} F${s.fields.find(x => x.id === j.fieldId)?.num ?? '?'} · ${j.phase}</li>`).join('')}</ul>` : ''}</div>
  </div>`;
}

if (cloud.signedIn) void start(); else showLogin();
