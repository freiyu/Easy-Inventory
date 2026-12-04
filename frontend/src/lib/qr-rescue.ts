// What to try when ZXing gives up on a photo of an EZI label (V13-06). Both ways only make new pictures; ZXing still
// reads them with its own error check, so a wrong guess reads as nothing. Measured on simulated phone photos.
//  - rebuild: corner squares cut off or hidden are drawn again from the ones that can be seen.
//  - deblur: a guessed blur (out of focus, or the hand moved) is taken back out.
// shortcut: perspective is ignored and only versions 1 and 2 are rebuilt (EZI item codes), extend if codes get longer.

const picture = (data: Uint8ClampedArray, width: number, height: number) => ({ data, width, height, colorSpace: "srgb" }) as ImageData;

function grey({ data, width, height }: ImageData): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = data[4 * i] * 0.299 + data[4 * i + 1] * 0.587 + data[4 * i + 2] * 0.114;
  return out;
}

/** 1 for the dark pixels, split at Otsu's threshold. */
function darkPixels(g: Uint8Array): Uint8Array {
  const hist = new Array<number>(256).fill(0);
  let total = 0;
  for (const v of g) {
    hist[v]++;
    total += v;
  }
  let count = 0, sum = 0, best = 0, cut = 127;
  for (let v = 0; v < 256; v++) {
    count += hist[v];
    sum += v * hist[v];
    const rest = g.length - count;
    if (!count || !rest) continue;
    const between = count * rest * (sum / count - (total - sum) / rest) ** 2;
    if (between > best) {
      best = between;
      cut = v;
    }
  }
  return g.map((v) => (v <= cut ? 1 : 0));
}

/** The middle of a corner square, and the size of one module there. */
interface Corner { x: number; y: number; m: number; score: number }

/** Dark squares with a white ring and then a dark ring around them, whole or cut by the edge of the picture. */
function corners(dark: Uint8Array, w: number, h: number): Corner[] {
  const seen = new Uint8Array(w * h);
  const out: Corner[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!dark[start] || seen[start]) continue;
    let area = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, sx = 0, sy = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w, y = (i - x) / w;
      area++;
      sx += x;
      sy += y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < w * h && dark[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, side = Math.max(bw, bh);
    if (area < 30 || Math.min(bw, bh) < side * 0.55 || area < bw * bh * 0.65 || side > Math.min(w, h) / 3) continue;
    // The area stays the same when the label is turned; a square cut by the edge keeps its other side whole.
    const cutX = x0 === 0 || x1 === w - 1, cutY = y0 === 0 || y1 === h - 1;
    const m = cutX ? bh / 3.2 : cutY ? bw / 3.2 : Math.sqrt(area) / 3;
    const x = x0 === 0 ? x1 + 0.5 - bh / 2 : x1 === w - 1 ? x0 - 0.5 + bh / 2 : sx / area;
    const y = y0 === 0 ? y1 + 0.5 - bw / 2 : y1 === h - 1 ? y0 - 0.5 + bw / 2 : sy / area;
    const ring = (r: number, want: number) => {
      let right = 0, inside = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const px = Math.round(x + dx * r * m), py = Math.round(y + dy * r * m);
        if (px < 0 || py < 0 || px >= w || py >= h) continue; // cut off: does not count
        inside++;
        right += dark[py * w + px] === want ? 1 : 0;
      }
      return inside < 3 ? 0 : right / inside;
    };
    const score = Math.min(ring(2, 0), ring(3, 1));
    if (score >= 0.65) out.push({ x, y, m, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}

/** Top left, top right, bottom left: every choice of three, and the third worked out where only two are seen. */
function triples(c: Corner[]): [Corner, Corner, Corner][] {
  const out: [Corner, Corner, Corner][] = [];
  for (const a of c) for (const b of c) for (const d of c) if (a !== b && a !== d && b !== d) out.push([a, b, d]);
  for (const p of c) {
    for (const q of c) {
      if (p === q) continue;
      const dx = q.x - p.x, dy = q.y - p.y, m = (p.m + q.m) / 2;
      const third = (x: number, y: number): Corner => ({ x, y, m, score: 0 });
      out.push([p, q, third(p.x - dy, p.y + dx)]); // p top left, q to its right
      out.push([p, third(p.x + dy, p.y - dx), q]); // p top left, q below it
      out.push([third(p.x + (dx + dy) / 2, p.y + (dy - dx) / 2), p, q]); // p top right, q bottom left
    }
  }
  return out;
}

/** In the 7 by 7 corner square, whether the module at (u, v) is dark. */
const inSquare = (u: number, v: number) => {
  const d = Math.max(Math.abs(u - 3), Math.abs(v - 3));
  return d <= 1 || d === 3;
};

/** The label drawn again, flat and clean: modules sampled from the photo, fixed patterns drawn as they must be. */
function draw(dark: Uint8Array, w: number, h: number, [tl, tr, bl]: [Corner, Corner, Corner], n: number): ImageData {
  const quiet = 4, px = 6, size = (n + 2 * quiet) * px;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const u = (c - 3) / (n - 7), v = (r - 3) / (n - 7);
      const x = Math.round(tl.x + u * (tr.x - tl.x) + v * (bl.x - tl.x)), y = Math.round(tl.y + u * (tr.y - tl.y) + v * (bl.y - tl.y));
      let on = x >= 0 && y >= 0 && x < w && y < h && dark[y * w + x] === 1;
      for (const [cx, cy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
        // the square and the white line around it
        if (c >= cx - 1 && c <= cx + 7 && r >= cy - 1 && r <= cy + 7) on = c >= cx && c < cx + 7 && r >= cy && r < cy + 7 && inSquare(c - cx, r - cy);
      }
      if ((r === 6 && c > 7 && c < n - 8) || (c === 6 && r > 7 && r < n - 8)) on = (r + c) % 2 === 0; // timing lines
      if (!on) continue;
      for (let yy = 0; yy < px; yy++) {
        for (let xx = 0; xx < px; xx++) data.set([0, 0, 0, 255], (((r + quiet) * px + yy) * size + (c + quiet) * px + xx) * 4);
      }
    }
  }
  return picture(data, size, size);
}

/** Clean redrawings of the label for each believable placing of its corner squares; most pictures give none. */
export function rebuild(image: ImageData): ImageData[] {
  const { width: w, height: h } = image;
  const dark = darkPixels(grey(image));
  const out: ImageData[] = [];
  for (const [tl, tr, bl] of triples(corners(dark, w, h))) {
    const ax = tr.x - tl.x, ay = tr.y - tl.y, bx = bl.x - tl.x, by = bl.y - tl.y;
    const a = Math.hypot(ax, ay), b = Math.hypot(bx, by), m = (tl.m + tr.m + bl.m) / 3;
    // Two sides of equal length at a right angle, turning the right way.
    if (ax * by - ay * bx <= 0 || Math.abs(a - b) > 0.15 * a || Math.abs(ax * bx + ay * by) > 0.2 * a * b) continue;
    for (const n of [21, 25]) {
      if (Math.abs((a + b) / 2 / m - (n - 7)) <= (n - 7) * 0.18) out.push(draw(dark, w, h, [tl, tr, bl], n));
      if (out.length === 24) return out;
    }
  }
  return out;
}

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((2 * Math.PI) / len) * (inverse ? 1 : -1), wr = Math.cos(angle), wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2;
        const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** FFT of a square n by n picture: rows, then columns. */
function fft2(re: Float64Array, im: Float64Array, n: number, inverse: boolean) {
  for (let y = 0; y < n; y++) fft(re.subarray(y * n, (y + 1) * n), im.subarray(y * n, (y + 1) * n), inverse);
  const r = new Float64Array(n), i = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      r[y] = re[y * n + x];
      i[y] = im[y * n + x];
    }
    fft(r, i, inverse);
    for (let y = 0; y < n; y++) {
      re[y * n + x] = r[y];
      im[y * n + x] = i[y];
    }
  }
}

/** A blur as [x, y, weight] around the pixel. */
type Blur = [number, number, number][];

function outOfFocus(sigma: number): Blur {
  const r = Math.ceil(3 * sigma);
  const out: Blur = [];
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) out.push([x, y, Math.exp(-(x * x + y * y) / (2 * sigma * sigma))]);
  return out;
}

const moved = (length: number, angle: number): Blur =>
  Array.from({ length }, (_, i) => [Math.round((i - (length - 1) / 2) * Math.cos(angle)), Math.round((i - (length - 1) / 2) * Math.sin(angle)), 1]);

// Guesses in pixels of a picture 200 wide, and how much to trust the photo's noise (smaller sharpens harder).
const GUESSES = {
  soft: { noise: 0.001, blurs: [1.5, 2.2, 2.8, 3.5, 4.5].map(outOfFocus) },
  shake: { noise: 0.01, blurs: [5, 7, 9, 11, 13].flatMap((length) => Array.from({ length: 12 }, (_, i) => moved(length, (i * Math.PI) / 12))) },
};

/** The picture with each guessed blur of one kind removed (Wiener filter). */
export function* deblur(image: ImageData, kind: keyof typeof GUESSES): Generator<ImageData> {
  const { width: w, height: h } = image;
  const g = grey(image);
  let n = 1;
  while (n < Math.max(w, h) * 1.2) n *= 2;
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  const left = (n - w) >> 1, top = (n - h) >> 1;
  // The edge pixels are carried outwards, so the border of the picture does not ring.
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) re[y * n + x] = g[Math.min(h - 1, Math.max(0, y - top)) * w + Math.min(w - 1, Math.max(0, x - left))];
  }
  fft2(re, im, n, false);
  const { noise, blurs } = GUESSES[kind];
  for (const blur of blurs) {
    const hr = new Float64Array(n * n), hi = new Float64Array(n * n);
    const total = blur.reduce((sum, p) => sum + p[2], 0);
    for (const [x, y, weight] of blur) hr[((y + n) % n) * n + ((x + n) % n)] += weight / total;
    fft2(hr, hi, n, false);
    for (let i = 0; i < n * n; i++) {
      const d = hr[i] * hr[i] + hi[i] * hi[i] + noise;
      const r = (re[i] * hr[i] + im[i] * hi[i]) / d;
      hi[i] = (im[i] * hr[i] - re[i] * hi[i]) / d;
      hr[i] = r;
    }
    fft2(hr, hi, n, true);
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const j = 4 * (y * w + x);
        data[j] = data[j + 1] = data[j + 2] = hr[(y + top) * n + x + left] / (n * n);
      }
    }
    yield picture(data, w, h);
  }
}
