# Lockrail

**Don't bite on the fake. Slam the gate on the real rush.**

Lockrail is a 60-second, one-screen arcade game built for a booth. Two chutes, two gates. A ripple drops into a chute. A **hollow dashed ring** is a fake: it scatters on its own. A **solid pack** is real: it clicks onto the rail and drains toward the gate. Call the gate under the real pack after it locks. Call too early, or on the fake's side, and you've spent the beat on air.

Play it: **https://lockrail.markmorgan-dev.workers.dev**. No account, no install, no network requests after the page loads.

## Controls

| Action | Keyboard | Touch / mouse |
| --- | --- | --- |
| Start or replay | Any game key, `Space` or `Enter` | Tap any button |
| Left gate | `1`, `Numpad 1` or `←` | **1 LEFT** |
| Right gate | `2`, `Numpad 2` or `→` | **2 RIGHT** |
| Both gates (one spare per run, opens from beat 4) | `3`, `Numpad 3` or `↓` | **3 BOTH** |

A run lasts exactly 60 seconds. Results stay up for 12 seconds, then the booth returns to the Attract demo on its own. A walk-away mid-run returns to Attract after 12 seconds without saving a score. The kiosk keeps one local best score in the browser; there are no names or accounts.

Add `?seed=<number>` to the URL to replay the same beat sequence.

## Offline booth kiosk

The kiosk is the same production build, served from loopback by a dependency-free Node script. It needs Node 23.6 or newer and Chrome. No `npm install` on the booth machine.

```sh
npm ci && npm run build        # on a build machine
node serve.mjs                 # on the booth machine, from the shipped folder
```

Then open `http://127.0.0.1:4173/` in Chrome, full screen. Ship only `dist/` and `serve.mjs` (about 46 KB). Options: `--port <n>` and `--dir <folder>`. `Ctrl+C` stops the server cleanly. Keep the same port and Chrome profile so the kiosk best survives restarts.

## Develop

```sh
npm ci
npm run dev          # Vite dev server on 127.0.0.1:5173
npm test             # rules, booth state machine, directors, evaluator, selection rule
npm run build        # type checks (DOM and DOM-free core) + production bundle
```

WebStorm run configurations live in `.run/`:

- **Lockrail Kiosk** builds, then runs `serve.mjs`.
- **Lockrail Dev Server** runs `npm run dev`.
- **Lockrail Debug (Chrome)** attaches the JavaScript debugger to the dev server at seed 5, for breakpoints in `src/core/booth.ts` and `src/ui/host.ts`.

The game core (`src/core`) and the directors (`src/director`) never touch the DOM, canvas, audio or clock. Time is integer milliseconds passed in from outside, so the browser, the bots and the tests run the same code.

## Verify

```sh
npm run eval                 # Director A vs B on 1,000 locked holdout seeds
npm run eval:tuning          # the same on the 200 tuning seeds
npm run verify               # booth checks in headless Chrome: real-time desktop and touch runs, resets, 100 accelerated cycles, leak controls
```

`npm run verify` needs Playwright; point `PLAYWRIGHT_MODULE` at a Playwright install's `index.mjs`. Screenshots and `verify-results.json` land in `.proof/` (or `--out <folder>`).

**100-cycle endurance.** The default pass runs 100 cycles at 20× game speed in one page with no reloads. For 100 real-time, full-length scored runs (about two hours):

```sh
node scripts/verify-booth.mjs --speed 1 --cycles 100 --skip-mutation --out .proof/endurance
```

It reports frame-interval p95 for the first and last ten plays, matched-state heap at reset 10 and reset 100, and listener, timer, animation-frame and audio-voice counts.

## How the beat sequence was chosen

Two directors were built against the same game core, rules, renderer and cue art, and compared on 1,000 unseen paired seeds with four bot players. Director A, the seeded shuffle, ships. See [AI_SHOWCASE.md](AI_SHOWCASE.md) for the evaluator, the controls and the full numbers, and `eval/director-bakeoff.json` for every per-seed result.

## Deploy

```sh
npm run deploy               # build + wrangler deploy (static assets only, no Worker code)
```

## Original work and license

Lockrail is original work. Every name, shape, color, sound and line of copy was made for this game. There are no third-party images, fonts, sound files, footage, logos or data: the art is drawn in Canvas 2D at runtime, text uses system fonts, and every sound is synthesized with Web Audio.

Code is released under the [MIT License](LICENSE).
