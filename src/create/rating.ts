import { type CustomTrack, HEIGHT_GAP, POINT_GAP } from '../sim/custom';
import { FINISH_RUNOFF } from '../sim/track';

/** How hard a ride is, from its bends and hills. */
export function rating(metres: number, corners: number, climb: number) {
  const k = corners / (metres / 1000) + climb / (metres / 1000) / 12;
  return k < 2 ? 'Easy' : k < 4 ? 'Medium' : 'Hard';
}

/** Facts about a finished track, for the menus and the prize. */
export function facts(t: CustomTrack) {
  const metres = (t.road.length / 2 - 1) * POINT_GAP - FINISH_RUNOFF;
  let climb = 0;
  for (let i = 1; i < Math.min(t.heights.length, metres / HEIGHT_GAP); i++) climb += Math.max(0, t.heights[i]! - t.heights[i - 1]!) / 100;
  const hard = rating(metres, t.corners, climb);
  // Players choose these roads themselves, so they never pay as well as the built-in tracks.
  const pay = Math.min(0.95, 0.3 + (metres / 1000) * 0.06 + (hard === 'Hard' ? 0.2 : hard === 'Medium' ? 0.1 : 0));
  return { metres, climb, hard, pay };
}
