# ⚡ Neon Rift Runner

A fast, glowing **canvas arcade runner** built with vanilla HTML, CSS and
JavaScript — no build step, no frameworks, no image or audio assets. Pilot a
neon ship down a three-lane rift, dodge barriers and drones, chain energy
shards to raise your combo multiplier, and grab power-ups to survive as the
speed keeps climbing.

## ▶ Play

```bash
npm start          # serves the folder at http://localhost:8000
```

Then open <http://localhost:8000>. Any static file server works too
(`npx serve .`, VS Code Live Server, GitHub Pages, …). Opening `index.html`
directly from disk also works in most browsers, but a local server is
recommended because the game uses ES modules.

## 🎮 How to play

| Action | Keyboard | Touch |
| --- | --- | --- |
| Change lane | `←` `→` or `A` / `D` | Swipe left / right, tap screen edge, or on-screen buttons |
| Jump | `Space`, `↑` or `W` | Swipe up, tap centre, or Jump button |
| Pause | `P` or `Esc` | ⏸ button |
| Mute | `M` | 🔊 button |

- **Barriers** (pink, striped) are low — jump them or dodge them.
- **Drones** (red) are tall — they cannot be jumped; change lanes.
- **Energy shards** (cyan diamonds) build your combo: every 5 chained shards
  raises the score multiplier, up to **×5**. Let the combo timer expire — or
  take a hit — and it resets.
- **Power-ups**: 🧲 Magnet pulls nearby shards to you, 🛡 Shield absorbs one
  hit, ⏳ Slow-mo slows the world while you keep full control.
- Every 400 m the **level** rises: the rift gets faster and busier.
- Pick your pace on the start menu: 🌙 **Chill**, ⚡ **Normal** or
  🔥 **Overdrive** (faster, denser, but scores multiply faster).
- Your **high score** is saved in `localStorage`.

Spawning is fairness-checked: an obstacle row never blocks all three lanes,
so there is always a survivable path — and shard trails are placed down a
free lane to reward taking it.

## ✨ Features

- Endless lane-dodger / runner hybrid with smooth, tilted lane changes and a
  parabolic jump arc with a ground shadow
- Combo multiplier, score + distance HUD, level banners, game-over stats
- Three power-ups (magnet, shield, slow-mo) with on-screen timers
- Particles, engine trail, parallax starfield, scrolling neon grid,
  screen shake, invulnerability blink after a shield break
- **WebAudio synth sound effects** — every blip is generated in code,
  with a mute toggle that persists between visits
- Responsive, retina-crisp canvas scaling; full mobile touch controls
- Delta-timed game loop, so gameplay speed is identical at any frame rate
- Auto-pause when the tab loses focus

## 🧪 Tests

The rules of the game live in a pure module (`src/game-logic.js`) with no DOM
or canvas dependencies, so they are unit-tested directly in Node:

```bash
npm test           # node --test tests/
```

Coverage includes lane clamping, collision (including jump clearance and
unjumpable drones), combo tiers/scoring/reset rules, spawn fairness
(6,000 generated rows across difficulties and levels always leave a free
lane), and difficulty/speed/spawn scaling caps.

## 🗂 Project structure

```
neon-rift-runner/
├── index.html              # page, HUD, menus and overlays
├── src/
│   ├── styles.css          # neon theme, overlays, touch controls
│   ├── app.js              # canvas rendering, input, audio, game loop
│   └── game-logic.js       # pure rules: lanes, collisions, combo, spawning
├── tests/
│   └── game-logic.test.js  # node:test suite for the pure logic
├── package.json
└── LICENSE
```

## 🛠 Built with

- HTML5 Canvas 2D
- Vanilla JavaScript (ES modules)
- WebAudio API
- Node's built-in test runner

## 📄 License

[MIT](LICENSE) © Md Tayeafur Rahman Salman
