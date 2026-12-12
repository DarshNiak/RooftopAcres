// iOS home-screen app fix: with the translucent status bar, iOS can report the layout
// viewport (100%, inset: 0, window.innerHeight) one status bar shorter than the screen,
// leaving an empty strip under the tab bar — and sometimes innerHeight is right while
// `bottom: 0` layers still end short (seen after a reload). So in an iOS home-screen app
// we always size the full-screen layers to the real screen in pixels; browsers, Android
// and desktop never take this path.

/** The real screen height to use (px), or 0 when the normal viewport is right. */
export function iosStandaloneHeight(): number {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone !== true) return 0;
  const portrait = window.innerHeight > window.innerWidth;
  // iOS keeps screen.width/height in portrait terms whatever the orientation
  const full = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const gap = full - window.innerHeight;
  // none, or a status bar's worth (about 20–62 pt); anything else is not this bug
  return gap >= 0 && gap <= 80 ? full : 0;
}

/** Height of the game's full-screen layers (canvas, HUD): the screen's in an iOS home-screen app, else innerHeight. */
export function viewHeight(): number {
  return iosStandaloneHeight() || window.innerHeight;
}

/** Keep `html.ios-full` and `--app-h` in step with the screen (call once at start). */
export function watchViewport() {
  let last = -1;
  const apply = () => {
    const h = iosStandaloneHeight();
    document.documentElement.classList.toggle('ios-full', h > 0);
    if (h) document.documentElement.style.setProperty('--app-h', `${h}px`);
    else document.documentElement.style.removeProperty('--app-h');
    // the 3D view sizes itself on resize: tell it when only our height changed
    if (last >= 0 && h !== last) window.dispatchEvent(new Event('resize'));
    last = h;
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 300));
  // iOS can settle the viewport late (after load, a reload, or coming back to the app)
  window.addEventListener('pageshow', apply);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(apply, 100); });
  for (const t of [250, 1000, 2500]) setTimeout(apply, t);
}
