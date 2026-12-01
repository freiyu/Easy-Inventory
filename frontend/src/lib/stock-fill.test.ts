import { describe, expect, it } from "vitest";
import { stockFill } from "./stock-fill";

describe("stockFill", () => {
  it("puts the minimum in the middle and stops at full", () => {
    expect(stockFill(10, 10)).toBe(50);
    expect(stockFill(5, 10)).toBe(25);
    expect(stockFill(500, 10)).toBe(100);
  });
  it("is empty without stock and full when no minimum is set", () => {
    expect(stockFill(0, 10)).toBe(0);
    expect(stockFill(0, 0)).toBe(0);
    expect(stockFill(3, 0)).toBe(100);
  });
});
