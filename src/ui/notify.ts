// Optional notifications (§1a.6), off by default. Without a server they can only appear while
// the game is open but not in front (another tab or window): a field ripens, hired work
// finishes, a truck pays, friends' news arrives. Push to a closed game needs M8's server.
import { settings } from '../audio/core';

const supported = () => typeof Notification !== 'undefined';

/** Ask the browser once the player switches notifications on. */
export async function askNotify(): Promise<boolean> {
  if (!supported()) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  try { return (await Notification.requestPermission()) === 'granted'; } catch { return false; }
}

/** Show a notification if the player wants them and isn't looking at the game right now. */
export function notify(title: string, body: string, tag?: string) {
  if (!settings.notify || !supported() || Notification.permission !== 'granted') return;
  if (!document.hidden && document.hasFocus()) return;
  try { new Notification(title, { body, tag, icon: `${import.meta.env.BASE_URL}icon.svg` }); } catch { /* some mobiles only allow it from a service worker */ }
}
