https://darshniak.github.io/RooftopAcres/
# Rooftop Acres

A light, cartoon browser farming game where a group of friends share one farm career for life.
By RTE — Roof Top Entertainment. The full design is in [`Rooftop-Acres-PRD.md`](Rooftop-Acres-PRD.md).

## Play
The game is published with GitHub Pages from the `gh-pages` branch. It runs on phones (portrait and landscape)
and on PC, and can be added to the home screen.

**Controls**
- Phone: drag to look around, pinch to zoom, double-tap to zoom in, tap a field to see it.
- PC: drag or WASD / arrow keys to pan, mouse wheel or + / − to zoom, click a field, Esc to close.
- ⟲ ⟳ rotate the view in 90° steps, ⌖ returns to the farmyard.

## Accounts & careers
On start you log in with a **username + 4-digit PIN** (created on first use, stored on this device). You can run any
number of **careers** (farms). The creator is the owner and adds friends by their exact username (☰ → Farmers);
only those usernames can open or join that farm. ☰ → Home switches career, ☰ → Log out switches user.

## Status
Milestone **M0 (skeleton)**: the Willowbrook Valley map (26 fields, roads, river, farmyard, co-op, mill, town),
iso camera with pan / zoom / rotate, HUD shell, PWA install and offline cache, deploy workflow,
login + careers + farm members, autosave of every career in the browser (IndexedDB).
Next: M1 fields & coverage, M2 vehicles & auto-drive, M3 growth, harvest and selling.

## Develop
```bash
npm install
npm run dev        # local dev server
npm test           # unit tests (Vitest)
npm run build      # type-check + production build into dist/
npm run e2e        # browser smoke test (needs `npx vite preview --port 4173` running)
```

## Deploy
`.github/workflows/deploy.yml` runs on every push to `main` (and the current development branch):
`npm ci` → `npm test` → `npm run build` → publishes `dist/` to the **`gh-pages`** branch.
One-time setup: repository **Settings → Pages → Build and deployment → Deploy from a branch → `gh-pages` / `(root)`**.

Saves live in your browser (IndexedDB), one per career, autosaved every 10 s.
