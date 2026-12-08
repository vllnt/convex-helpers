import { z } from "zod";

import type { ConvexValidator } from "./types.js";

/** Thrown when a Convex validator kind has no MCP (zod/JSON Schema) mapping. */
export class UnsupportedValidatorError extends Error {
  constructor(kind: string) {
    super(
      `Unsupported Convex validator kind: "${kind}". This may be from a newer version of Convex.`,
    );
    this.name = "UnsupportedValidatorError";
  }
}

function isConvexValidator(value: unknown): value is ConvexValidator {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "isOptional" in value
  );
}

function isLiteralValue(
  value: unknown,
): value is boolean | null | number | string {
  const t = typeof value;
  return t === "string" || t === "number" || t === "boolean" || value === null;
}

function isAllStringLiteralUnion(
  members: ConvexValidator[],
): members is (ConvexValidator & { value: string })[] {
  return (
    members.length > 1 &&
    members.every((m) => m.kind === "literal" && typeof m.value === "string")
  );
}

function hasAtLeastTwo<T>(array: T[]): array is [T, T, ...T[]] {
  return array.length >= 2;
}

// Callers guarantee array.length >= 2 (checked by isAllStringLiteralUnion or by the length === 1 return before it)
function asTuple<T>(array: T[]): [T, T, ...T[]] {
  /* v8 ignore start -- callers guarantee length >= 2 */
  if (!hasAtLeastTwo(array)) throw new Error("Expected at least 2 elements");
  /* v8 ignore stop */
  return array;
}

const INT64_PATTERN = /^-?\d+$/;

function int64Schema(): z.ZodType {
  return z
    .string()
    .regex(INT64_PATTERN, "Expected a decimal 64-bit integer string")
    .refine((value) => {
      // zod runs this check even when the regex failed; BigInt() would throw.
      if (!INT64_PATTERN.test(value)) return true;
      const parsed = BigInt(value);
      return parsed >= -(1n << 63n) && parsed <= (1n << 63n) - 1n;
    }, "Integer is outside the signed 64-bit range")
    .transform(BigInt)
    .describe(
      "64-bit integer as string (converted to BigInt before Convex dispatch)",
    );
}

function bytesSchema(): z.ZodType {
  return z
    .string()
    .refine((value) => {
      try {
        atob(value);
        return true;
      } catch {
        return false;
      }
    }, "Expected base64-encoded binary data")
    .transform(
      (value) =>
        Uint8Array.from(
          atob(value),
          /* v8 ignore next -- a one-character string always has a code point at 0 */
          (character) => character.codePointAt(0) ?? 0,
        ).buffer,
    )
    .describe("Binary data as base64-encoded string");
}

function idSchema(validator: ConvexValidator): z.ZodType {
  return z
    .string()
    .describe(
      validator.tableName
        ? `Convex document ID for table '${validator.tableName}'`
        : "Convex document ID",
    );
}

function literalSchema(validator: ConvexValidator): z.ZodType {
  if (!isLiteralValue(validator.value)) {
    throw new UnsupportedValidatorError("literal (unsupported value type)");
  }
  return z.literal(validator.value);
}

function arraySchema(validator: ConvexValidator): z.ZodType {
  if (!validator.element) {
    throw new UnsupportedValidatorError("array (missing element)");
  }
  return z.array(convertValidator(validator.element));
}

function convertFields(
  fields: Record<string, ConvexValidator>,
): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, field]) => [
      key,
      convertValidator(field),
    ]),
  );
}

function objectSchema(validator: ConvexValidator): z.ZodType {
  if (!validator.fields) {
    return z.object({});
  }
  return z.object(convertFields(validator.fields));
}

function unionSchema(validator: ConvexValidator): z.ZodType {
  if (!validator.members || validator.members.length === 0) {
    throw new UnsupportedValidatorError("union (missing members)");
  }
  if (isAllStringLiteralUnion(validator.members)) {
    const values = validator.members.map((m) => m.value);
    return z.enum(asTuple(values));
  }
  const converted = validator.members.map((m) => convertValidator(m));
  if (converted.length === 1) {
    const [single] = converted;
    /* v8 ignore start -- impossible after converted.length === 1; needed for noUncheckedIndexedAccess */
    if (!single) throw new UnsupportedValidatorError("union (missing member)");
    /* v8 ignore stop */
    return single;
  }
  return z.union(asTuple(converted));
}

function recordSchema(validator: ConvexValidator): z.ZodType {
  if (!validator.key || !validator.value) {
    throw new UnsupportedValidatorError("record (missing key or value)");
  }
  const keyKind = validator.key.kind;
  if (keyKind !== "string" && keyKind !== "id") {
    throw new UnsupportedValidatorError(
      `record key must be string or id, got "${keyKind}"`,
    );
  }
  const valueValidator = validator.value;
  if (!isConvexValidator(valueValidator)) {
    throw new UnsupportedValidatorError("record (invalid value validator)");
  }
  // Key kind validated as "string" | "id" above — always maps to z.string()
  return z.record(z.string(), convertValidator(valueValidator));
}

const CONVERTERS = new Map<string, (validator: ConvexValidator) => z.ZodType>([
  ["any", () => z.any()],
  ["array", arraySchema],
  ["boolean", () => z.boolean()],
  ["bytes", bytesSchema],
  ["float64", () => z.number()],
  ["id", idSchema],
  ["int64", int64Schema],
  ["literal", literalSchema],
  ["null", () => z.null()],
  ["object", objectSchema],
  ["record", recordSchema],
  ["string", () => z.string()],
  ["union", unionSchema],
]);

function convertKind(validator: ConvexValidator): z.ZodType {
  const convert = CONVERTERS.get(validator.kind);
  if (convert === undefined) {
    throw new UnsupportedValidatorError(validator.kind);
  }
  return convert(validator);
}

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, whose text this change keeps as is
/**
 * Converts one Convex validator to a zod schema.
 *
 * @param validator - A Convex validator (`v.*`)
 * @returns The matching zod schema; it is optional when the validator is
 *   optional
 * @throws {UnsupportedValidatorError} For kinds with no mapping
 */
// eslint-disable-next-line @typescript-eslint/no-deprecated -- the published return type in dist/mcp/validators.d.ts stays z.ZodTypeAny
export function convertValidator(validator: ConvexValidator): z.ZodTypeAny {
  const base = convertKind(validator);
  if (validator.isOptional === "optional") {
    return base.optional();
  }
  return base;
}

/**
 * Converts a `v.object()` args validator to a zod object schema.
 *
 * @param argumentsValidator - The function's `v.object({...})` args validator
 * @returns A zod object schema
 * @throws {Error} When the validator is not a `v.object()`
 * @throws {UnsupportedValidatorError} When a field's validator kind has no
 *   mapping
 */
// eslint-disable-next-line unicorn/prevent-abbreviations -- published name exported from ./mcp; renaming would change the API
export function convexArgsToZod(
  argumentsValidator: ConvexValidator,
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the published return type in dist/mcp/validators.d.ts stays z.ZodTypeAny
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  if (argumentsValidator.kind !== "object") {
    throw new Error("Convex function args must be a v.object() validator");
  }
  if (!argumentsValidator.fields) {
    return z.object({});
  }
  return z.object(convertFields(argumentsValidator.fields));
}
