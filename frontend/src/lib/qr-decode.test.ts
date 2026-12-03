import { describe, expect, it } from "vitest";
import { qrMatrix } from "./qr";
import { decodeQr, scaledSize } from "./qr-decode";

/** The label EZI prints, as RGBA pixels: quiet zone of 4 modules, `px` pixels per module. */
function picture(value: string, px: number) {
  const m = qrMatrix(value)!;
  const side = (m.length + 8) * px;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (m[Math.floor(y / px) - 4]?.[Math.floor(x / px) - 4]) data.set([0, 0, 0, 255], (y * side + x) * 4);
    }
  }
  return { data, side };
}

describe("decodeQr", () => {
  it("reads the item code from a generated EZI label", () => {
    for (const code of ["OFF-ELK-0001", "KTR-ATK-10000"]) {
      const { data, side } = picture(code, 6);
      expect(decodeQr(data, side, side)).toBe(code);
    }
  });

  it("gives null for a picture without a code", () => {
    expect(decodeQr(new Uint8ClampedArray(200 * 200 * 4).fill(255), 200, 200)).toBeNull();
  });
});

describe("scaledSize", () => {
  it("shrinks a large photo to the limit and never enlarges", () => {
    expect(scaledSize(4000, 3000, 1000)).toEqual([1000, 750]);
    expect(scaledSize(3000, 4000, 1600)).toEqual([1200, 1600]);
    expect(scaledSize(800, 600, 1000)).toEqual([800, 600]);
  });
});
