// Map positions. Map tiles use a global grid at zoom 14; the game uses metres around a track's
// origin, with +z north and +x west, because a rider's right is -x when heading along +z.

export const ZOOM = 14;
export const EXTENT = 4096;
const SPAN = 2 ** ZOOM * EXTENT;
const EARTH = 40075016.686;

export interface LngLat {
  lng: number;
  lat: number;
}
/** A point on the global tile grid. */
export interface GridPoint {
  x: number;
  y: number;
}

export function toGrid(p: LngLat): GridPoint {
  const lat = (p.lat * Math.PI) / 180;
  return { x: ((p.lng + 180) / 360) * SPAN, y: ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * SPAN };
}
export function fromGrid(g: GridPoint): LngLat {
  return { lng: (g.x / SPAN) * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * g.y) / SPAN))) * 180) / Math.PI };
}
/** Metres per grid unit at a latitude. */
export const gridScale = (lat: number) => (EARTH * Math.cos((lat * Math.PI) / 180)) / SPAN;

/** Turns grid points into game metres around an origin, and back. */
export class Frame {
  private readonly o: GridPoint;
  readonly scale: number;
  constructor(readonly origin: LngLat) {
    this.o = toGrid(origin);
    this.scale = gridScale(origin.lat);
  }
  x(gx: number) {
    return (this.o.x - gx) * this.scale;
  }
  z(gy: number) {
    return (this.o.y - gy) * this.scale;
  }
  at(p: LngLat) {
    const g = toGrid(p);
    return { x: this.x(g.x), z: this.z(g.y) };
  }
  toGrid(x: number, z: number): GridPoint {
    return { x: this.o.x - x / this.scale, y: this.o.y - z / this.scale };
  }
  toLngLat(x: number, z: number): LngLat {
    return fromGrid(this.toGrid(x, z));
  }
}
