import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./auth";

describe("team password hashing", () => {
  it("never stores the password itself and accepts the right one", () => {
    const stored = hashPassword("nile-2026");
    expect(stored.startsWith("scrypt:")).toBe(true);
    expect(stored.includes("nile-2026")).toBe(false);
    expect(verifyPassword("nile-2026", stored)).toBe(true);
  });

  it("rejects a wrong password and a malformed record", () => {
    const stored = hashPassword("nile-2026");
    expect(verifyPassword("nile-2027", stored)).toBe(false);
    expect(verifyPassword("", stored)).toBe(false);
    expect(verifyPassword("nile-2026", "not-a-hash")).toBe(false);
  });

  it("salts every hash, so the same password hashes differently", () => {
    expect(hashPassword("same-password")).not.toBe(hashPassword("same-password"));
  });
});
