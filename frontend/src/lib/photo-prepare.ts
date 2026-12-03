// The server stores JPEG, PNG or WebP up to 2 MB. Phone photos are larger, and downloaded pictures often carry the
// wrong extension, so the browser makes whatever it can open fit before sending (v1.3 bug fix).
import { PHOTO_MAX_BYTES } from "./constants";
import { scaledSize } from "./qr-decode";

/** The type the server would see in these bytes, or null (same checks as backend/src/services/photos.ts). */
export function sniffPhoto(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return "image/png";
  return text(0, 4) === "RIFF" && text(8, 12) === "WEBP" ? "image/webp" : null;
}

/** [longer side, JPEG quality], tried until the result fits. */
const STEPS: [number, number][] = [[1600, 0.85], [1600, 0.7], [1000, 0.7]];

/** The picture ready to upload, or null when the browser cannot open it. */
export async function preparePhoto(file: Blob): Promise<Blob | null> {
  const type = sniffPhoto(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (type && file.size <= PHOTO_MAX_BYTES) return new Blob([file], { type });
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d")!;
  try {
    for (const [side, quality] of STEPS) {
      const [w, h] = scaledSize(bitmap.width, bitmap.height, side);
      canvas.width = w;
      canvas.height = h;
      g.fillStyle = "white"; // JPEG has no transparency
      g.fillRect(0, 0, w, h);
      g.drawImage(bitmap, 0, 0, w, h);
      const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (out && out.size <= PHOTO_MAX_BYTES) return out;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
