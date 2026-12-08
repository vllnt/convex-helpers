import { describe, expect, it } from "vitest";

import { stringifyConvex } from "../src/mcp/serialization.js";

/** An explicit `undefined` argument, as callers pass it. */
const missing = undefined;

describe("stringifyConvex", () => {
  it("preserves native bigint and bytes with Convex tagged JSON", () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    expect(JSON.parse(stringifyConvex({ bytes, count: 42n }))).toEqual({
      bytes: { $bytes: "AQID" },
      count: { $integer: "KgAAAAAAAAA=" },
    });
  });

  it("normalizes undefined to null", () => {
    expect(stringifyConvex(missing)).toBe("null");
  });
});
