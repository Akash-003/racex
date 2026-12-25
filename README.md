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

## Tracks from real places

CREATE A TRACK on the title screen opens a map. Tap roads to draw a ride of 2 to 8 km, pick a look and build it.

- `src/create/` is the map screen (MapLibre, loaded only when opened). `src/maps/` reads roads, buildings and water from OpenFreeMap tiles, heights from the AWS terrain tiles, follows the roads between points and rounds the corners to what a bike can take. `src/sim/custom.ts` is the stored form of a track and turns it into one the game can race. `src/render/street.ts` builds the Real street look. `src/maps/width.ts` works out how wide the real street is; only the Real street look uses it, and the other tracks keep the usual width.
- Made tracks are kept in the browser (`racex-mine`), up to 40, and are not in online rooms yet.
- Place search uses Nominatim, only when the player presses FIND. Its rules forbid searching on every key press.
- `src/maps/photos.ts` puts real street photos from Mapillary (CC BY-SA 4.0, credit must stay) on the building fronts of the Real street look. It needs a Mapillary client token in `.env.local` as `VITE_MAPILLARY_TOKEN` when building; players' browsers send it, so it is not a secret. Without it, or where there are no photos since 2021, fronts are drawn. Fronts no photo shows borrow one from nearby on the same street.
- Map data © OpenStreetMap contributors (ODbL). The credit on the map must stay.
- Checks: `npx tsx tools/maptest.ts` (real routes, raced without a browser), `tools/roadclear.mjs` (nothing covers the road in any look), `tools/streetshot.mjs` (pictures).
