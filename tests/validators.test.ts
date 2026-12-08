import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { ConvexValidator } from "../src/mcp/types.js";
import {
  convertValidator,
  convexArgsToZod as convexArgumentsToZod,
  UnsupportedValidatorError,
} from "../src/mcp/validators.js";

import { makeValidator } from "./mcp-helpers.js";

/** The input under test; `v.null()` and `v.any()` must accept `null`. */
// eslint-disable-next-line unicorn/no-null -- null is the value these tests feed in
const nullValue = null;

/** An explicit `undefined` argument, as callers pass it. */
const missing = undefined;

function makeOptionalValidator(
  kind: string,
  extra: Partial<ConvexValidator> = {},
): ConvexValidator {
  return { isOptional: "optional", kind, ...extra };
}

describe("convertValidator", () => {
  it("converts string", () => {
    const schema = convertValidator(makeValidator("string"));
    expect(schema.parse("hello")).toBe("hello");
    expect(() => schema.parse(123)).toThrow();
  });

  it("converts float64 (number)", () => {
    const schema = convertValidator(makeValidator("float64"));
    expect(schema.parse(42.5)).toBe(42.5);
    expect(() => schema.parse("hello")).toThrow();
  });

  it("converts boolean", () => {
    const schema = convertValidator(makeValidator("boolean"));
    expect(schema.parse(true)).toBe(true);
    expect(() => schema.parse("true")).toThrow();
  });

  it("converts null", () => {
    const schema = convertValidator(makeValidator("null"));
    expect(schema.parse(nullValue)).toBe(nullValue);
    expect(() => schema.parse(missing)).toThrow();
  });

  it("converts JSON int64 strings to bounded bigint values", () => {
    const schema = convertValidator(makeValidator("int64"));
    expect(schema.parse("12345")).toBe(12_345n);
    expect(schema.parse("-9223372036854775808")).toBe(-(1n << 63n));
    expect(() => schema.parse("9223372036854775808")).toThrow();
    expect(() => schema.parse("1.5")).toThrow();
    expect(schema.description).toContain("64-bit integer");
  });

  describe("malformed int64 strings return the decimal-string issue instead of throwing", () => {
    const malformed = ["12abc", "1.5", "0x10", "1e3"];
    const message = "Expected a decimal 64-bit integer string";
    const schemas = {
      array: convertValidator(
        makeValidator("array", {
          element: makeValidator("int64"),
        }),
      ),
      object: convertValidator(
        makeValidator("object", {
          fields: { value: makeValidator("int64") },
        }),
      ),
      optional: convertValidator(makeOptionalValidator("int64")),
      plain: convertValidator(makeValidator("int64")),
    };
    const wrap = {
      array: (value: string) => [value],
      object: (value: string) => ({ value }),
      optional: (value: string) => value,
      plain: (value: string) => value,
    };

    for (const [shape, schema] of Object.entries(schemas)) {
      for (const value of malformed) {
        it(`${shape}: ${JSON.stringify(value)}`, () => {
          const result = schema.safeParse(
            wrap[shape as keyof typeof wrap](value),
          );
          expect(result.success).toBe(false);
          expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            message,
          ]);
        });
      }
    }

    it("keeps the range check for well-formed strings", () => {
      const result = schemas.plain.safeParse("-9223372036854775809");
      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        "Integer is outside the signed 64-bit range",
      ]);
      expect(schemas.plain.parse("9223372036854775807")).toBe((1n << 63n) - 1n);
    });
  });

  it("returns the base64 issue for invalid bytes strings instead of throwing", () => {
    const schema = convertValidator(makeValidator("bytes"));
    for (const value of ["%%%", "A", "AQID=", " 7"]) {
      const result = schema.safeParse(value);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message)).toEqual([
        "Expected base64-encoded binary data",
      ]);
    }
  });

  it("converts base64 JSON strings to ArrayBuffer values", () => {
    const schema = convertValidator(makeValidator("bytes"));
    expect(new Uint8Array(schema.parse("AQID") as ArrayBuffer)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(() => schema.parse("%%%")).toThrow();
    expect(schema.description).toContain("base64");
  });

  it("converts id with table name description (AC-10)", () => {
    const schema = convertValidator(
      makeValidator("id", { tableName: "spaces" }),
    );
    expect(schema.parse("abc123")).toBe("abc123");
    expect(schema.description).toContain("Convex document ID");
    expect(schema.description).toContain("spaces");
  });

  it("converts id without table name", () => {
    const schema = convertValidator(makeValidator("id"));
    expect(schema.description).toContain("Convex document ID");
  });

  it("converts literal string", () => {
    const schema = convertValidator(
      makeValidator("literal", { value: "hello" }),
    );
    expect(schema.parse("hello")).toBe("hello");
    expect(() => schema.parse("world")).toThrow();
  });

  it("converts literal number", () => {
    const schema = convertValidator(makeValidator("literal", { value: 42 }));
    expect(schema.parse(42)).toBe(42);
    expect(() => schema.parse(43)).toThrow();
  });

  it("converts array", () => {
    const schema = convertValidator(
      makeValidator("array", {
        element: makeValidator("string"),
      }),
    );
    expect(schema.parse(["a", "b"])).toEqual(["a", "b"]);
    expect(() => schema.parse([1, 2])).toThrow();
  });

  it("converts object", () => {
    const schema = convertValidator(
      makeValidator("object", {
        fields: {
          age: makeValidator("float64"),
          name: makeValidator("string"),
        },
      }),
    );
    expect(schema.parse({ age: 30, name: "Alice" })).toEqual({
      age: 30,
      name: "Alice",
    });
    expect(() => schema.parse({ name: 123 })).toThrow();
  });

  it("converts object with optional fields", () => {
    const schema = convertValidator(
      makeValidator("object", {
        fields: {
          desc: makeOptionalValidator("string"),
          name: makeValidator("string"),
        },
      }),
    );
    expect(schema.parse({ name: "Alice" })).toEqual({ name: "Alice" });
    expect(schema.parse({ desc: "Hi", name: "Alice" })).toEqual({
      desc: "Hi",
      name: "Alice",
    });
  });

  it("converts nested objects", () => {
    const schema = convertValidator(
      makeValidator("object", {
        fields: {
          nested: makeValidator("object", {
            fields: {
              deep: makeValidator("array", {
                element: makeValidator("string"),
              }),
            },
          }),
        },
      }),
    );
    expect(schema.parse({ nested: { deep: ["a", "b"] } })).toEqual({
      nested: { deep: ["a", "b"] },
    });
  });

  it("converts union of literals to enum (AC-11)", () => {
    const schema = convertValidator(
      makeValidator("union", {
        members: [
          makeValidator("literal", { value: "a" }),
          makeValidator("literal", { value: "b" }),
          makeValidator("literal", { value: "c" }),
        ],
      }),
    );
    expect(schema.parse("a")).toBe("a");
    expect(schema.parse("b")).toBe("b");
    expect(() => schema.parse("d")).toThrow();

    const jsonSchema = z.toJSONSchema(schema);
    expect(jsonSchema).toHaveProperty("enum");
    expect(jsonSchema.enum).toEqual(["a", "b", "c"]);
  });

  it("converts union of numeric literals to z.union of z.literal (not z.enum)", () => {
    const schema = convertValidator(
      makeValidator("union", {
        members: [
          makeValidator("literal", { value: 1 }),
          makeValidator("literal", { value: 2 }),
          makeValidator("literal", { value: 3 }),
        ],
      }),
    );
    expect(schema.parse(1)).toBe(1);
    expect(schema.parse(2)).toBe(2);
    expect(() => schema.parse(4)).toThrow();
    expect(() => schema.parse("1")).toThrow();
  });

  it("converts mixed union", () => {
    const schema = convertValidator(
      makeValidator("union", {
        members: [makeValidator("string"), makeValidator("float64")],
      }),
    );
    expect(schema.parse("hello")).toBe("hello");
    expect(schema.parse(42)).toBe(42);
    expect(() => schema.parse(true)).toThrow();
  });

  it("converts record", () => {
    const schema = convertValidator(
      makeValidator("record", {
        key: makeValidator("string"),
        value: makeValidator("float64"),
      }),
    );
    expect(schema.parse({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    expect(() => schema.parse({ a: "not a number" })).toThrow();
  });

  it("converts any", () => {
    const schema = convertValidator(makeValidator("any"));
    expect(schema.parse("anything")).toBe("anything");
    expect(schema.parse(42)).toBe(42);
    expect(schema.parse(nullValue)).toBe(nullValue);
  });

  it("converts optional validators", () => {
    const schema = convertValidator(makeOptionalValidator("string"));
    expect(schema.parse("hello")).toBe("hello");
    expect(schema.parse(missing)).toBeUndefined();
  });

  it("throws UnsupportedValidatorError for unknown kinds (AC-13)", () => {
    expect(() => convertValidator(makeValidator("futureType"))).toThrow(
      UnsupportedValidatorError,
    );
    expect(() => convertValidator(makeValidator("futureType"))).toThrow(
      "futureType",
    );
  });

  it("throws on array with missing element", () => {
    expect(() => convertValidator(makeValidator("array"))).toThrow(
      UnsupportedValidatorError,
    );
  });

  it("throws on union with missing members", () => {
    expect(() =>
      convertValidator(makeValidator("union", { members: [] })),
    ).toThrow(UnsupportedValidatorError);
  });

  it("throws on record with missing key/value", () => {
    expect(() => convertValidator(makeValidator("record"))).toThrow(
      UnsupportedValidatorError,
    );
    expect(() =>
      convertValidator(
        makeValidator("record", { key: makeValidator("string") }),
      ),
    ).toThrow(UnsupportedValidatorError);
  });

  it("throws on record with non-string key", () => {
    expect(() =>
      convertValidator(
        makeValidator("record", {
          key: makeValidator("float64"),
          value: makeValidator("string"),
        }),
      ),
    ).toThrow('record key must be string or id, got "float64"');
  });

  it("throws on record with invalid value validator", () => {
    expect(() =>
      convertValidator(
        makeValidator("record", {
          key: makeValidator("string"),
          value: "not-a-validator",
        }),
      ),
    ).toThrow("record (invalid value validator)");
  });

  it("throws on literal with unsupported value type", () => {
    expect(() =>
      convertValidator(makeValidator("literal", { value: undefined })),
    ).toThrow("literal (unsupported value type)");
    expect(() =>
      convertValidator(makeValidator("literal", { value: { nested: true } })),
    ).toThrow("literal (unsupported value type)");
  });

  it("handles object with no fields (returns empty object schema)", () => {
    const schema = convertValidator(makeValidator("object"));
    expect(schema.parse({})).toEqual({});
  });

  it("handles single-member union", () => {
    const schema = convertValidator(
      makeValidator("union", {
        members: [makeValidator("string")],
      }),
    );
    expect(schema.parse("hello")).toBe("hello");
  });
});

describe("convexArgsToZod", () => {
  it("converts object validator to Zod object", () => {
    const zodSchema = convexArgumentsToZod(
      makeValidator("object", {
        fields: {
          count: makeValidator("float64"),
          name: makeValidator("string"),
        },
      }),
    );
    expect(zodSchema.parse({ count: 5, name: "test" })).toEqual({
      count: 5,
      name: "test",
    });
  });

  it("handles empty object", () => {
    const zodSchema = convexArgumentsToZod(
      makeValidator("object", { fields: {} }),
    );
    expect(zodSchema.parse({})).toEqual({});
  });

  it("handles object with no fields property", () => {
    const zodSchema = convexArgumentsToZod(makeValidator("object"));
    expect(zodSchema.parse({})).toEqual({});
  });

  it("throws on non-object validator", () => {
    expect(() => convexArgumentsToZod(makeValidator("string"))).toThrow(
      "v.object()",
    );
  });
});
