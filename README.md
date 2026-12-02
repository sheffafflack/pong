# RALLY — 3D Table Tennis

A browser-based 3D table-tennis arcade game built with Three.js.

## Run locally
Open a terminal in the project folder and run:

    py -3.12 -m http.server 8000

Then visit http://localhost:8000. ES modules need a local web server; do not open the HTML through file://.

## Deploy on GitHub Pages
1. Open repository Settings → Pages.
2. Choose Deploy from a branch.
3. Select main and /(root), then Save.
4. Wait for the deployment to finish.

## Modes
- Elite CPU: fast reactions and accurate tracking.
- Punishment AI: tracks repeated player positioning and adapts to predictable patterns.
- AI Showdown: autonomous match mode.
- Practice: a more forgiving opponent.

## Controls
- Mouse or W/S / arrow keys: move your racket.
- Space: serve.
- Esc: pause.
- Mobile: use the on-screen directional controls.

Three.js and the display fonts load from CDNs, so an internet connection is required. No build step or package installation is needed.
