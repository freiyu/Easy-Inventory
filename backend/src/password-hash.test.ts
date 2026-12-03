// argon2 0.45.1 (EZI 1.2.x) wrote the parameters as m,p,t; 0.45.2 writes m,t,p. Accounts made before the upgrade must
// still sign in, so a hash from the old version is kept here (of a made-up password).
import argon2 from "argon2";
import { expect, test } from "vitest";

const FROM_0_45_1 = "$argon2id$v=19$m=65536,p=4,t=3$MVkaNbo73fcYvfnA7O3YCQ$b74gom/1BrLeltJx3BsvPaZ8l+0GWgvHS+7OvmXlvZo";

test("a password hashed by 1.2.x still verifies, and new hashes use the standard order", async () => {
  expect(await argon2.verify(FROM_0_45_1, "fake-password-1")).toBe(true);
  expect(await argon2.verify(FROM_0_45_1, "fake-password-2")).toBe(false);
  expect(await argon2.hash("fake-password-1", { type: argon2.argon2id })).toMatch(/\$m=\d+,t=\d+,p=\d+\$/);
});
