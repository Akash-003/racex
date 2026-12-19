# RaceX

A browser motorcycle combat racer in stylised low-poly 3D. Desktop (keyboard or gamepad) and phones in landscape (tilt or on-screen steering).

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
