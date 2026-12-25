# RaceX

A browser motorcycle combat racer with five tracks, three bikes, a bike shop and police chases. Desktop (keyboard or gamepad) and phones in landscape (tilt or on-screen steering).

## Run it

```
npm install
npm run dev      # local dev server, also reachable from a phone on the same network
npm run build    # static build in dist/
```

## Racing friends online

Up to six people open a room with a five-letter code or its link (`?room=CODE`). Browsers connect straight to each other over WebRTC, using [Trystero](https://github.com/dmotz/trystero); public relays only introduce them, so there is no server or account to run and the game still works from static hosting.

- Everyone simulates their own bike. One player's browser (the authority) also runs traffic, rivals and police, and the next player takes over if it leaves or goes quiet.
- Some mobile and office networks block direct connections. A TURN server fixes that: pass `turnConfig` to `joinRoom` in `src/net/room.ts`.
- When messages change, raise `VERSION` in `src/net/room.ts` so old pages are told to reload.
- Checks: `npx tsx tools/nettest.ts` (six players on bad networks, no browser) and `tools/friends.mjs` (three real browsers, with `tools/relay.mjs`).

## Layout

- `src/sim/` race rules: track, riders, traffic, AI, combat. No rendering code, so a server can run it later for online multiplayer.
- `src/render/` Three.js world, models and camera.
- `src/net/` rooms (`room.ts`) and keeping one race the same on every screen (`race.ts`).
- `src/input/` keyboard, gamepad, touch and tilt mapped to one set of controls.
- `src/ui` lives in `index.html` + `src/style.css`; `src/main.ts` wires it all together.
- `public/assets/` models, textures, sounds and loading pictures.
- `tools/` and `dev/` scripts and pages used to prepare the assets and check the game. Some have paths from the machine they were written on; the game does not need them.

## Licences

The bike and rider models are other people's work under Creative Commons licences, and some forbid commercial use. Keep the credits in `public/assets/CREDITS.txt` and on the title screen. This is a free, non-commercial game.
