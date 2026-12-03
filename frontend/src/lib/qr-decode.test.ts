import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule } from "zxing-wasm/reader";
import { qrMatrix } from "./qr";
import { decodeQr, scaledSize, unsharp } from "./qr-decode";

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
