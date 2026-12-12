// iOS home-screen app fix: with the translucent status bar, iOS can report the layout
// viewport (100%, inset: 0, window.innerHeight) one status bar shorter than the screen,
// leaving an empty strip under the tab bar. Only when an iOS home-screen app reports a
// short height do we size the full-screen layers to the real screen; browsers, Android
// and desktop never take this path (and if iOS fixes the bug, the check stops firing).

/** The real screen height to use (px), or 0 when the normal viewport is right. */
export function iosStandaloneHeight(): number {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone !== true) return 0;
  const portrait = window.innerHeight > window.innerWidth;
  // iOS keeps screen.width/height in portrait terms whatever the orientation
  const full = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const gap = full - window.innerHeight;
  // a status bar's worth (about 20–62 pt); anything else is not this bug
  return gap > 0 && gap <= 80 ? full : 0;
}

/** Height of the game's full-screen layers (canvas, HUD): the screen's in an iOS home-screen app, else innerHeight. */
export function viewHeight(): number {
  return iosStandaloneHeight() || window.innerHeight;
}

/** Keep `html.ios-full` and `--app-h` in step with the screen (call once at start). */
export function watchViewport() {
  const apply = () => {
    const h = iosStandaloneHeight();
    document.documentElement.classList.toggle('ios-full', h > 0);
    if (h) document.documentElement.style.setProperty('--app-h', `${h}px`);
    else document.documentElement.style.removeProperty('--app-h');
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 300));
}
