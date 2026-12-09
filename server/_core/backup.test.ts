import { describe, expect, it } from "vitest";
import { sqlLiteral } from "./backup";

describe("sqlLiteral", () => {
  it("quotes text and doubles single quotes so a dump cannot break out of a string", () => {
    expect(sqlLiteral("O'Brien")).toBe("'O''Brien'");
    expect(sqlLiteral("'; DROP TABLE orders; --")).toBe("'''; DROP TABLE orders; --'");
    expect(sqlLiteral("line one\nline two")).toBe("'line one\nline two'");
    expect(sqlLiteral("back\\slash")).toBe("'back\\slash'");
  });

  it("writes nulls, numbers, booleans and timestamps unquoted where Postgres expects it", () => {
    expect(sqlLiteral(null)).toBe("NULL");
    expect(sqlLiteral(undefined)).toBe("NULL");
    expect(sqlLiteral(0)).toBe("0");
    expect(sqlLiteral(980.5)).toBe("980.5");
    expect(sqlLiteral(true)).toBe("true");
    expect(sqlLiteral(new Date("2026-12-09T18:00:00.000Z"))).toBe("'2026-12-09T18:00:00.000Z'");
  });

  it("writes json and binary values in a form Postgres reads back", () => {
    expect(sqlLiteral({ a: 1 })).toBe("'{\"a\":1}'");
    expect(sqlLiteral(Buffer.from([0xde, 0xad]))).toBe("'\\xdead'");
    expect(sqlLiteral(["a", "b"])).toBe("ARRAY['a', 'b']");
  });
});
