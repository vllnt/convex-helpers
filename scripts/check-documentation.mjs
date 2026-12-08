import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** @param {string} path */
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/** @type {{ peerDependencies: { convex: string } }} */
const packageJson = JSON.parse(read("package.json"));
const range = packageJson.peerDependencies.convex;
["docs/API.md", "llms.txt"].forEach((path) => {
  const documented = [...read(path).matchAll(/convex@([^`\s]+)/gu)].map(
    (match) => match[1],
  );
  assert.ok(documented.length > 0, `${path}: missing Convex peer range`);
  documented.forEach((value) => {
    assert.equal(value, range, `${path}: stale Convex peer range`);
  });
});
const minimum = range.replace(/^\^/u, "");
assert.ok(
  read(".github/ISSUE_TEMPLATE/bug.yml").includes(`placeholder: "${minimum}"`),
  "Bug template: stale Convex version example",
);
