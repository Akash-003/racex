import type { LngLat } from './geo';

// Ground heights from the public Terrain Tiles on AWS: pictures whose colours hold metres.

const URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const Z = 13;

/** Turns an image into its pixels. Tests outside a browser bring their own. */
export type ReadPixels = (blob: Blob) => Promise<{ width: number; data: ArrayLike<number> }>;
const browserPixels: ReadPixels = async (blob) => {
  // Colour correction would change the numbers.
  const img = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
};
let readPixels = browserPixels;
export const setPixelReader = (r: ReadPixels) => (readPixels = r);

/** Metres above the sea at each place. Without a height map the land is flat. */
export async function heightsAt(places: LngLat[]): Promise<number[]> {
  const tiles = new Map<string, Promise<{ width: number; data: ArrayLike<number> }>>();
  const n = 2 ** Z;
  try {
    return await Promise.all(
      places.map(async ({ lng, lat }) => {
        const x = ((lng + 180) / 360) * n;
        const y = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
        const key = `${Math.floor(x)}/${Math.floor(y)}`;
        let tile = tiles.get(key);
        if (!tile) {
          tile = fetch(`${URL}/${Z}/${key}.png`).then(async (r) => {
            if (!r.ok) throw new Error(`height map: HTTP ${r.status}`);
            return readPixels(await r.blob());
          });
          tiles.set(key, tile);
        }
        const { width, data } = await tile;
        const px = Math.min(width - 1, Math.floor((x % 1) * width));
        const py = Math.min(width - 1, Math.floor((y % 1) * width));
        const i = (py * width + px) * 4;
        // Below the sea counts as sea level.
        return Math.max(0, data[i]! * 256 + data[i + 1]! + data[i + 2]! / 256 - 32768);
      }),
    );
  } catch (err) {
    console.warn('No height map, so the track is flat.', err);
    return places.map(() => 0);
  }
}
