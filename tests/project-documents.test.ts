import { describe, expect, it } from "vitest";

import { read } from "./package-exports.js";

/**
 * Keeps ROADMAP.md and AGENTS.md in step with what the package ships, so the
 * README's roadmap link and agent guidance do not describe an older state.
 */

const roadmap = read("ROADMAP.md");
const manifest = JSON.parse(read("package.json")) as {
  exports: Record<string, unknown>;
};

const phases = [
  ...roadmap.matchAll(/^## (\S+) \[(\w+)\]\n([\s\S]*?)(?=^## |(?![\s\S]))/gmu),
].map(([, name = "", status = "", body = ""]) => ({
  checked: (body.match(/^- \[x\]/gmu) ?? []).length,
  name,
  status,
  unchecked: (body.match(/^- \[ \]/gmu) ?? []).length,
}));

describe("ROADMAP.md", () => {
  it("marks a phase DONE exactly when all its items are checked", () => {
    expect(phases.length).toBeGreaterThan(0);
    const wrong = phases.filter(
      ({ checked, status, unchecked }) =>
        (status === "DONE") !== (checked > 0 && unchecked === 0),
    );
    expect(wrong.map(({ name, status }) => `${name} [${status}]`)).toEqual([]);
  });

  it("names only ACTIVE phases under Now", () => {
    const now = /^\*\*Now:\*\* (.+)$/mu.exec(roadmap)?.[1] ?? "";
    const named = phases.filter(({ name }) => now.includes(`\`${name}\``));
    expect(named.length).toBeGreaterThan(0);
    expect(named.map(({ status }) => status)).toEqual(
      named.map(() => "ACTIVE"),
    );
  });

  it("does not call a shipped entry point unreleased", () => {
    const shipped = Object.keys(manifest.exports).filter((key) => key !== ".");
    const stale = roadmap
      .split(/\n\n/u)
      .filter((paragraph) => /\bunreleased\b/iu.test(paragraph))
      .filter((paragraph) =>
        shipped.some((entry) => paragraph.includes(`\`${entry}\``)),
      );
    expect(stale).toEqual([]);
  });
});

describe("AGENTS.md", () => {
  it("agrees with NOTICE that ./builders and ./validators follow convex-helpers", () => {
    expect(read("NOTICE")).toMatch(
      /\.\/builders and \.\/validators entry points follow/u,
    );
    const agents = read("AGENTS.md");
    expect(agents).not.toMatch(/does not clone/u);
    expect(agents).toMatch(
      /`\.\/builders` and `\.\/validators` are API-compatible/u,
    );
  });
});
