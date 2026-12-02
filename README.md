# Rally Lab — Autonomous 3D Table Tennis

A browser-based 3D table-tennis simulation based on [bvinothraj/ping-pong](https://github.com/bvinothraj/ping-pong) (MIT). This fork retains the original MIT license and attribution.

## Fork changes

- Autonomous **Computer Pro vs Learning AI** self-play; no human mouse control is required.
- Both paddles use forward trajectory simulation with gravity, table bounce, and net response to predict legal interception in both X and Y.
- Computer Pro uses a fast predictive controller and aims away from the learner.
- Learning AI uses a persistent Q-learning action table, epsilon exploration, and reward/penalty feedback for five shot lanes.
- The learned brain is saved in browser localStorage and survives refreshes.
- Fixed-step physics at 120 Hz with a 1×–30× simulation-speed control.
- Singles service uses the correct own-half-then-receiver-half sequence; diagonal service is not required in singles.
- Automatic service rotation: every two points, then every point at deuce. First to 11, win by two.

## Run locally

Requires Node.js 18+.

```bash
npm install
npm run dev
```

Open the Vite URL. Production build: `npm run build` then `npm run preview`.

## Training

Use the speed slider to accelerate self-play up to 30×. The learner explores five shot lanes (left, mid-left, center, mid-right, right) and updates Q-values from point outcomes. The learned brain is stored in localStorage. **Reset Learning Brain** clears it.

## Source and attribution

Original base: [bvinothraj/ping-pong](https://github.com/bvinothraj/ping-pong), MIT License. This fork modifies the controllers, serve rules, scoring/service rotation, training loop, and interface. See [LICENSE](./LICENSE) for the full MIT terms.
