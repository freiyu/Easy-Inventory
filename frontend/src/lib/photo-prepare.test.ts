import { describe, expect, it } from "vitest";
import { sniffPhoto } from "./photo-prepare";

const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));

describe("sniffPhoto", () => {
  it("names the type from the content, whatever the file is called", () => {
    expect(sniffPhoto(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffPhoto(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffPhoto(bytes("RIFF", [0, 0, 0, 0], "WEBP"))).toBe("image/webp");
  });

  it("is null for anything the server would refuse", () => {
    for (const other of [bytes("GIF89a"), bytes([0, 0, 0, 32], "ftypavif"), bytes("hello"), bytes()]) expect(sniffPhoto(other)).toBeNull();
  });
});
