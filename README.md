# RaceX

A browser motorcycle combat racer with five tracks, three bikes, a bike shop and police chases. Desktop (keyboard or gamepad) and phones in landscape (tilt or on-screen steering).

## Run it

```
npm install
npm run dev      # local dev server, also reachable from a phone on the same network
npm run build    # static build in dist/
```

## Layout

- `src/sim/` race rules: track, riders, traffic, AI, combat. No rendering code, so a server can run it later for online multiplayer.
- `src/render/` Three.js world, models and camera.
- `src/input/` keyboard, gamepad, touch and tilt mapped to one set of controls.
- `src/ui` lives in `index.html` + `src/style.css`; `src/main.ts` wires it all together.
- `public/assets/` models, textures, sounds and loading pictures.
- `tools/` and `dev/` scripts and pages used to prepare the assets and check the game. Some have paths from the machine they were written on; the game does not need them.

## Licences

The bike and rider models are other people's work under Creative Commons licences, and some forbid commercial use. Keep the credits in `public/assets/CREDITS.txt` and on the title screen. This is a free, non-commercial game.
