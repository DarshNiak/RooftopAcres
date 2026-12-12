// Fresh start (⚙️ Settings): throw away everything the browser keeps for the game — the offline
// cache, the service worker, cookies, session data — and restart it, so the newest version
// loads. Works the same in a home-screen web app (which has no refresh button): the page
// reloads itself. `erase` also wipes this phone's farms, profiles, photos and settings.

const DBS = ['rooftop-acres', 'rooftop-acres-album'];

function deleteDb(name: string): Promise<void> {
  return new Promise(res => {
    try {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = () => res();
      // still held open somewhere: give up waiting (the reload closes it)
      r.onblocked = () => setTimeout(res, 1500);
    } catch { res(); }
  });
}

function clearCookies() {
  const paths = ['/', location.pathname, location.pathname.replace(/[^/]*$/, '')];
  for (const c of document.cookie.split(';')) {
    const name = c.split('=')[0].trim();
    if (!name) continue;
    for (const p of paths) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${p}`;
  }
}

/** Clear the browser's copy of the game and restart it. */
export async function freshStart(erase: boolean) {
  const steps: Promise<unknown>[] = [];
  if ('serviceWorker' in navigator) steps.push(navigator.serviceWorker.getRegistrations().then(rs => Promise.all(rs.map(r => r.unregister()))).catch(() => {}));
  if (typeof caches !== 'undefined') steps.push(caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))).catch(() => {}));
  clearCookies();
  try { sessionStorage.clear(); } catch { /* private mode */ }
  if (erase) {
    try { localStorage.clear(); } catch { /* private mode */ }
    const names = new Set(DBS);
    try { for (const d of await (indexedDB.databases?.() ?? Promise.resolve([]))) if (d.name) names.add(d.name); } catch { /* not supported */ }
    for (const n of names) steps.push(deleteDb(n));
  }
  await Promise.race([Promise.all(steps), new Promise(r => setTimeout(r, 4000))]);
  // a new address skips any copy the browser still holds; main.ts tidies it away again
  const url = new URL(location.href);
  url.search = '';
  url.searchParams.set('fresh', String(Date.now()));
  location.replace(url.toString());
}

/** After a fresh start: drop ?fresh= from the address bar (keeps any other parameters). */
export function tidyFreshParam() {
  const url = new URL(location.href);
  if (!url.searchParams.has('fresh')) return;
  url.searchParams.delete('fresh');
  history.replaceState(null, '', url.toString());
}
