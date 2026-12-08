import { convexToJson, type Value } from "convex/values";

/** Serialize native Convex values using Convex's lossless tagged JSON format. */
export function stringifyConvex(value: unknown): string {
  // `undefined` (e.g. a void Convex function) prints as JSON null, like null.
  if (value === undefined) return "null";
  return JSON.stringify(convexToJson(value as Value), undefined, 2);
}
