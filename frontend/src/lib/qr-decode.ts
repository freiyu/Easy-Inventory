// Reading a QR label from a photo, in the browser (REQUIREMENT 5.4). The photo never leaves the device.
// ZXing (WebAssembly) reads photos of screens and tilted or soft labels that simpler readers miss. The library and
// its .wasm file load only when something is scanned, and the file is served by EZI itself, never from a CDN.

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

/** Phone photos are far larger than needed; the smaller tries smooth away a screen's pixel pattern. */
const SIZES = [1600, 1000, 600];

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
    for (const max of SIZES) {
      const [w, h] = scaledSize(bitmap.width, bitmap.height, max);
      canvas.width = w;
      canvas.height = h;
      g.drawImage(bitmap, 0, 0, w, h);
      const found = await decodeQr(g.getImageData(0, 0, w, h));
      if (found) return found;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
