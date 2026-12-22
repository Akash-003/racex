# Repaint maps for the rider: sponsor logos removed, colours replaced by masks the game paints with team colours.
# suit:   grey = cloth (1) with dark panels and seams.
# helmet: R = shading, G = white stripes, B = visor.
# boots:  R = shading, G = coloured trim.
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd
src, out = sys.argv[1:3]
load = lambda f: np.asarray(Image.open(f'{src}/textures/{f}').convert('RGB')).astype(np.float32)
save = lambda rgb, n: Image.fromarray(np.clip(rgb * 255, 0, 255).astype(np.uint8)).save(f'{out}/rider-{n}.jpg', quality=88)

s = load('Wolf3D_Outfit_Top.002_baseColor.jpeg'); navy = np.array([14, 62, 116.0])
lum = s @ [0.299, 0.587, 0.114]
dark = (s.max(2) < 60)                                     # stretch panels and seams
print_ = (np.abs(s - navy).max(2) > 38) & ~dark             # logos, stripes, coloured trim
lab, n = nd.label(dark); size = nd.sum(dark, lab, range(1, n + 1))
big = nd.binary_closing(np.isin(lab, 1 + np.flatnonzero(size > 900)), iterations=2)
near = nd.binary_dilation(nd.binary_closing(print_, iterations=9), iterations=4)
v = np.clip(lum / 47, 0, 1)
v[near] = 1.0
v[big] = 0.12
v = nd.gaussian_filter(v, 0.6)
save(np.repeat(v[..., None], 3, 2), 'suit')

h = load('Wolf3D_Headwear.002_baseColor.png') / 255; H, W = h.shape[:2]
r, g = h[..., 0].copy(), h[..., 1]
def heal(x, box, fill):  # box in shares of the picture
    x0, y0, x1, y1 = (int(b * W) for b in box); x[y0:y1, x0:x1] = fill
smooth = nd.gaussian_filter(r, 6)
white = np.clip((g - 0.2) / 0.6, 0, 1)
for box in [(0.36, 0.165, 0.64, 0.245), (0.465, 0.262, 0.54, 0.335)]: heal(white, box, 0); heal(r, box, smooth[int((box[1] + box[3]) / 2 * W), int(box[0] * W) + 40]) if box[0] > 0.4 else None
# Blur the scrollwork away along the brow.
x0, y0, x1, y1 = (int(b * W) for b in (0.42, 0.165, 0.58, 0.215)); r = r.copy(); r[y0:y1, x0:x1] = nd.gaussian_filter1d(r, 26, axis=1)[y0:y1, x0:x1]
shade = np.clip(r / 0.8, 0, 1)
shade = np.where(white > 0.1, np.maximum(shade, 0.9), shade)
yy, xx = np.mgrid[0:H, 0:W] / H
visor = ((xx > 0.03) & (xx < 0.32) & (yy > 0.69) & (yy < 1.0) & (r < 0.26)).astype(float)
visor = nd.gaussian_filter(nd.binary_opening(visor > 0, iterations=4).astype(float), 0.8)
save(np.dstack([shade, white, visor]), 'helmet')

b = load('Material.001_baseColor.jpeg'); lime = np.clip(((b[..., 1] - b[..., 2]) - 60) / 80, 0, 1)
blue = nd.gaussian_filter((nd.binary_closing((b[..., 2] > 60) & (lime < 0.3), iterations=6)).astype(float), 0.8)
save(np.dstack([0.35 + 0.4 * blue, lime, 0 * lime]), 'boots')
