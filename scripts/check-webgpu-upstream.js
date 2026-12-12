import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url)),
);
// Cesium tags sometimes omit the patch number. Ignore prereleases and
// dereferenced annotated tags, and compare numeric components.
function parts(tag) {
  const [major, minor, patch = 0] = tag.split(".").map(Number);
  return [major, minor, patch];
}
function compare(a, b) {
  const left = parts(a);
  const right = parts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}
const refs = execFileSync(
  "git",
  ["ls-remote", "--tags", "--refs", "https://github.com/CesiumGS/cesium.git"],
  { encoding: "utf8" },
);
const releases = [
  ...refs.matchAll(/refs\/tags\/(\d+\.\d+(?:\.\d+)?)\s*$/gm),
].map((m) => m[1]);
const latest = releases.sort(compare).at(-1);
if (!latest || compare(latest, version) !== 0) {
  throw new Error(
    `Check the Cesium port. Pinned ${version}, latest stable GitHub tag ${latest ?? "unknown"}.`,
  );
}
console.log(`CesiumJS ${version} matches the latest stable GitHub tag.`);
