// Reading a QR label from a photo, in the browser (REQUIREMENT 5.4). The photo never leaves the device.
// ZXing (WebAssembly) reads photos of screens and tilted or soft labels that simpler readers miss. The library and
// its .wasm file load only when something is scanned, and the file is served by EZI itself, never from a CDN.
// When it gives up, qr-rescue.ts repairs the picture and tries again.

import { deblur, rebuild } from "./qr-rescue";

export async function decodeQr(image: ImageData): Promise<string | null> {
  const { readBarcodes } = await import("zxing-wasm/reader");
  const [found] = await readBarcodes(image, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 1 });
  return found?.text.trim() || null;
}

/** Width and height with the longer side at most `max`. Never enlarges. */
export function scaledSize(width: number, height: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(width, height));
  return [Math.round(width * k), Math.round(height * k)];
}

/**
 * Grey picture with every difference from its surroundings (radius `r`) made stronger: brings back the edges of a
 * soft or slightly shaken photo.
 */
export function unsharp({ data, width: w, height: h }: ImageData, r: number, amount: number): ImageData {
  const grey = new Float32Array(w * h);
  const sum = new Float64Array((w + 1) * (h + 1)); // summed-area table, so each local mean costs four reads
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      grey[i] = data[4 * i] * 0.299 + data[4 * i + 1] * 0.587 + data[4 * i + 2] * 0.114;
      row += grey[i];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), i = y * w + x;
      const mean = (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      out[4 * i] = out[4 * i + 1] = out[4 * i + 2] = grey[i] + amount * (grey[i] - mean);
      out[4 * i + 3] = 255;
    }
  }
  return { data: out, width: w, height: h, colorSpace: "srgb" } as ImageData;
}

interface Attempt { max: number; pad?: boolean; sharpen?: boolean }

/**
 * Tried in this order until one reads (measured on simulated phone photos). The plain ones are quick. A white margin
 * gives back the quiet zone of a label cut at the edge; sharpening rescues soft ones.
 */
const ATTEMPTS: Attempt[] = [
  ...[1600, 1000, 600].map((max) => ({ max })),
  ...[1600, 1000, 600, 400, 280].map((max) => ({ max, pad: true })),
  ...[600, 400, 280].map((max) => ({ max, pad: true, sharpen: true })),
];

/** The photo shrunk to `max` on its longer side, with a white margin if `pad`; `keep` takes only that much of its middle. */
export type View = (max: number, pad: boolean, keep?: number) => ImageData;

/** Every way of reading a photo, cheapest first. Null when none finds a code. */
export async function readPhoto(view: View): Promise<string | null> {
  for (const { max, pad, sharpen } of ATTEMPTS) {
    const image = view(max, !!pad);
    const found = await decodeQr(sharpen ? unsharp(image, Math.max(2, Math.round(max / 60)), 2) : image);
    if (found) return found;
  }
  // Corner squares cut off or hidden: draw them again.
  for (const max of [600, 400, 280]) {
    for (const clean of rebuild(view(max, false))) {
      const found = await decodeQr(clean);
      if (found) return found;
    }
  }
  // Soft or shaken: take guessed blurs back out, of the whole photo and then of its middle (a small label).
  let tries = 0;
  for (const kind of ["soft", "shake"] as const) {
    for (const keep of [1, 0.55]) {
      for (const image of deblur(view(200, false, keep), kind)) {
        let found = await decodeQr(image);
        if (!found && kind === "soft") for (const clean of rebuild(image)) if ((found = await decodeQr(clean))) break;
        if (found) return found;
        if (++tries % 5 === 0) await new Promise((done) => setTimeout(done)); // lets the page keep drawing
      }
    }
  }
  return null;
}

let prepared = false;
async function loadReader() {
  if (prepared) return; // preparing again would start a second copy of the module
  const { prepareZXingModule } = await import("zxing-wasm/reader");
  // The library's default would fetch this from the internet.
  const wasm = new URL("../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url).href;
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm : prefix + path) } });
  prepared = true;
}

/** The code in the photo, or null when there is none. Rejects when the browser cannot open the file at all. */
export async function readQrFromFile(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  try {
    await loadReader();
    return await readPhoto((max, pad, keep = 1) => {
      const sw = bitmap.width * keep, sh = bitmap.height * keep;
      const [w, h] = scaledSize(sw, sh, max);
      const margin = pad ? Math.round(Math.max(w, h) * 0.12) : 0;
      canvas.width = w + 2 * margin;
      canvas.height = h + 2 * margin;
      g.fillStyle = "white";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, margin, margin, w, h);
      return g.getImageData(0, 0, canvas.width, canvas.height);
    });
  } finally {
    bitmap.close();
  }
}
