// Haptics that also work on iPhone. Safari on iOS has no navigator.vibrate, but since iOS 18 a
// "switch" checkbox gives a system haptic tick when it is toggled, and toggling it from script
// (clicking its label) inside a touch handler does the same. Android and others use vibrate().
// Respects ⚙️ "Vibration" (settings.haptics).
import { settings } from '../audio/core';

let label: HTMLLabelElement | null = null;

function iosTick() {
  if (!label) {
    label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
    const input = document.createElement('input');
    input.type = 'checkbox'; input.setAttribute('switch', ''); input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
  }
  label.click();
}

/** A haptic bump. `strong`: a firm double knock (the end stop of the steering wheel). */
export function bump(strong = false) {
  if (settings.haptics === false || typeof navigator === 'undefined') return;
  if ('vibrate' in navigator) {
    try { navigator.vibrate(strong ? [40, 35, 40] : 15); } catch { /* ignore */ }
    return;
  }
  iosTick();
  // iOS has one fixed tick strength: a second one just after makes the end stop feel firmer
  if (strong) setTimeout(iosTick, 70);
}
