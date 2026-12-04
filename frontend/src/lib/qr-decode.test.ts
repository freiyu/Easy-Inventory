import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule } from "zxing-wasm/reader";
import { qrMatrix } from "./qr";
import { decodeQr, readPhoto, scaledSize, unsharp, type View } from "./qr-decode";

beforeAll(() => {
  // In the browser the file is served by EZI; here it is read from disk.
  const wasm = readFileSync(new URL("../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url));
  prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer } });
});

/** The label EZI prints, as pixels: quiet zone of 4 modules, `px` pixels per module. */
function picture(value: string, px: number): ImageData {
  const m = qrMatrix(value)!;
  const side = (m.length + 8) * px;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (m[Math.floor(y / px) - 4]?.[Math.floor(x / px) - 4]) data.set([0, 0, 0, 255], (y * side + x) * 4);
    }
  }
  return { data, width: side, height: side, colorSpace: "srgb" } as ImageData;
}

describe("decodeQr", () => {
  it("reads the item code from a generated EZI label", async () => {
    for (const code of ["OFF-ELK-0001", "KTR-ATK-10000"]) expect(await decodeQr(picture(code, 6))).toBe(code);
  });

  it("gives null for a picture without a code", async () => {
    expect(await decodeQr({ data: new Uint8ClampedArray(200 * 200 * 4).fill(255), width: 200, height: 200, colorSpace: "srgb" } as ImageData)).toBeNull();
  });
});

describe("scaledSize", () => {
  it("shrinks a large photo to the limit and never enlarges", () => {
    expect(scaledSize(4000, 3000, 1000)).toEqual([1000, 750]);
    expect(scaledSize(3000, 4000, 1600)).toEqual([1200, 1600]);
    expect(scaledSize(800, 600, 1000)).toEqual([800, 600]);
  });
});

describe("unsharp", () => {
  it("steepens a soft edge and leaves flat areas alone", () => {
    const greys = [200, 200, 200, 170, 120, 70, 40, 40, 40];
    const image = { data: new Uint8ClampedArray(greys.flatMap((g) => [g, g, g, 255])), width: greys.length, height: 1, colorSpace: "srgb" } as ImageData;
    const out = unsharp(image, 2, 2);
    const at = (i: number) => out.data[i * 4];
    expect(at(0)).toBe(200);
    expect(at(8)).toBe(40);
    expect(at(3)).toBeGreaterThan(170);
    expect(at(5)).toBeLessThan(70);
  });
});

/** A 900 px "photo" of the label, symbol about half the frame, 20 px per module, as grey levels. */
function photo(value: string): Float32Array {
  const m = qrMatrix(value)!, from = 450 - (m.length / 2) * 20;
  return Float32Array.from({ length: 900 * 900 }, (_, i) => (m[Math.floor((Math.floor(i / 900) - from) / 20)]?.[Math.floor(((i % 900) - from) / 20)] ? 40 : 225));
}

/** Each pixel becomes the weighted average of the given offsets around it. */
function smear(g: Float32Array, offsets: [number, number, number?][]): Float32Array {
  const at = (x: number, y: number) => g[Math.min(899, Math.max(0, y)) * 900 + Math.min(899, Math.max(0, x))];
  const total = offsets.reduce((sum, o) => sum + (o[2] ?? 1), 0);
  return g.map((_, i) => offsets.reduce((sum, [dx, dy, w = 1]) => sum + w * at((i % 900) + dx, Math.floor(i / 900) + dy), 0) / total);
}
const line = (n: number, dx: number, dy: number) => Array.from({ length: n }, (_, i): [number, number] => [(i - (n >> 1)) * dx, (i - (n >> 1)) * dy]);
/** A lens out of focus along one axis: a bell curve of the given width (sigma). */
const bell = (sigma: number, dx: number, dy: number) => Array.from({ length: 5 * sigma + 1 }, (_, i): [number, number, number] => {
  const d = i - Math.round(2.5 * sigma);
  return [d * dx, d * dy, Math.exp(-(d * d) / (2 * sigma * sigma))];
});

/** What the browser does with a canvas: crop to the middle, shrink to `max`, add a white margin. */
function viewOf(g: Float32Array, left = 0): View {
  return (max, pad, keep = 1) => {
    const fw = Math.round((900 - left) * keep), fh = Math.round(900 * keep), x0 = left + ((900 - left - fw) >> 1), y0 = (900 - fh) >> 1;
    const k = Math.min(1, max / Math.max(fw, fh)), w = Math.round(fw * k), h = Math.round(fh * k);
    const margin = pad ? Math.round(Math.max(w, h) * 0.12) : 0, W = w + 2 * margin, H = h + 2 * margin;
    const data = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, n = 0;
        for (let yy = Math.floor(y / k); yy < Math.min(fh, Math.ceil((y + 1) / k)); yy++) {
          for (let xx = Math.floor(x / k); xx < Math.min(fw, Math.ceil((x + 1) / k)); xx++, n++) sum += g[(y0 + yy) * 900 + x0 + xx];
        }
        const i = ((y + margin) * W + x + margin) * 4;
        data[i] = data[i + 1] = data[i + 2] = sum / n;
      }
    }
    return { data, width: W, height: H, colorSpace: "srgb" } as ImageData;
  };
}

describe("readPhoto on bad photos of a label", { timeout: 60_000 }, () => {
  const code = "OFF-ELK-0001";
  it("reads one with two columns of the symbol cut off", async () => {
    expect(await readPhoto(viewOf(photo(code), 450 - 210 + 40))).toBe(code);
  });
  it("reads a soft one", async () => {
    expect(await readPhoto(viewOf(smear(smear(photo(code), bell(15, 1, 0)), bell(15, 0, 1))))).toBe(code);
  });
  it("reads a shaken one", async () => {
    expect(await readPhoto(viewOf(smear(photo(code), line(50, 0, 1))))).toBe(code);
  });
  it("gives null when there is no label", async () => {
    expect(await readPhoto(viewOf(Float32Array.from({ length: 900 * 900 }, (_, i) => 128 + 100 * Math.sin(i / 37) * Math.cos(i / 4111))))).toBeNull();
  });
});
