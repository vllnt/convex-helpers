import { describe, expect, it } from "vitest";

import { explodedParameterNames } from "../src/mcp/resources/params.js";

describe("explodedParameterNames", () => {
  it("names each exploded variable without its trailing *", () => {
    expect(explodedParameterNames("list://{ids*}")).toEqual(new Set(["ids"]));
    expect(explodedParameterNames("tagged://{id}{?tags*}")).toEqual(
      new Set(["tags"]),
    );
    expect(explodedParameterNames("pair://{id}{?a,b*}")).toEqual(
      new Set(["b"]),
    );
    expect(explodedParameterNames("file://{+path*}{.ext*}")).toEqual(
      new Set(["path", "ext"]),
    );
    expect(explodedParameterNames("spaced://{ ids* , x }")).toEqual(
      new Set(["ids"]),
    );
  });

  it("drops only the trailing * of a part", () => {
    expect(explodedParameterNames("odd://{a*b*}")).toEqual(new Set(["a*b"]));
  });

  it("ignores variables that are not exploded", () => {
    expect(explodedParameterNames("plain://{id}{?q}")).toEqual(new Set());
  });
});
