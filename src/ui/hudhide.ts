// One eye button hides the whole farm HUD for a clear view (phone screens are small).
// While hidden, only the farmers online stay at the top left, plus the eye to bring it
// back; driving controls stay. Shared by the farm view and the cab, remembered per device.

const KEY = 'ra.hudHidden';
let hidden = false;
try { hidden = localStorage.getItem(KEY) === '1'; } catch { /* private mode */ }
const subs: (() => void)[] = [];

export function hudHidden() { return hidden; }

export function setHudHidden(v: boolean) {
  hidden = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* private mode */ }
  applyHudHidden();
}

export function applyHudHidden() {
  document.body.classList.toggle('hud-hidden', hidden);
  for (const f of subs) f();
}

/** Run `f` now and whenever the setting changes. */
export function onHudHidden(f: () => void) { subs.push(f); f(); }
