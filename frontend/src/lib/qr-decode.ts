// Reading a QR label from a photo, in the browser (REQUIREMENT 5.4). The photo never leaves the device.
import jsQR from "jsqr";

export function decodeQr(data: Uint8ClampedArray, width: number, height: number): string | null {
  return jsQR(data, width, height, { inversionAttempts: "dontInvert" })?.data.trim() || null;
}

/** Width and height with the longer side at most `max`. Never enlarges. */
export function scaledSize(width: number, height: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(width, height));
  return [Math.round(width * k), Math.round(height * k)];
}

/** Phone photos are far larger than needed. A label that is small in the frame needs the second, finer try. */
const SIZES = [1000, 1600, 600];

/** The code in the photo, or null when there is none. Rejects when the browser cannot open the file at all. */
export async function readQrFromFile(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d", { willReadFrequently: true });
  try {
    for (const max of SIZES) {
      const [w, h] = scaledSize(bitmap.width, bitmap.height, max);
      canvas.width = w;
      canvas.height = h;
      g!.drawImage(bitmap, 0, 0, w, h);
      const found = decodeQr(g!.getImageData(0, 0, w, h).data, w, h);
      if (found) return found;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
