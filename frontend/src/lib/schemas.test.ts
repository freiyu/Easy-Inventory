import { describe, expect, it } from "vitest";
import { daysFromToday, today } from "./format";
import { outgoingSchema, serverErrors, validate } from "./schemas";

describe("serverErrors", () => {
  it("drops the general message when it repeats a field message", () => {
    expect(serverErrors({ code: "CONFLICT", message: "Code taken.", fields: { code: "Code taken." } })).toEqual({ code: "Code taken." });
  });
  it("keeps the general message when it adds something", () => {
    expect(serverErrors({ code: "VALIDATION_ERROR", message: "Check the fields.", fields: { name: "Required." } })).toEqual({ name: "Required.", _form: "Check the fields." });
    expect(serverErrors({ code: "FORBIDDEN", message: "No access." })).toEqual({ _form: "No access." });
  });
});

describe("stock dates", () => {
  const form = { destination: "Ruang rapat", lines: [{ itemId: "1", quantity: "1" }], notes: "" };
  it("accepts today and refuses tomorrow", () => {
    expect(validate(outgoingSchema, { ...form, date: today() }).ok).toBe(true);
    expect(validate(outgoingSchema, { ...form, date: daysFromToday(1) }).ok).toBe(false);
  });
});
