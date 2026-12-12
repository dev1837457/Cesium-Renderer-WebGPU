import { test } from "node:test";
import assert from "node:assert/strict";
import { compare } from "./compare-webgpu.js";

function fixture() {
  return [1, 2, 3].flatMap((round) =>
    ["base", "next"].map((checkout) => ({
      round,
      checkout,
      workload: "points",
      browser: "test",
      cpuFrameMs: { median: 1, p95: 2 },
      gpuTiming: { elapsedMs: { median: 0.1, p95: 0.2 } },
    })),
  );
}
test("one noisy round does not fail the comparison", () => {
  const rows = fixture();
  rows[1].cpuFrameMs.median = 15;
  assert(!compare(rows, "base", "next").some((r) => r.regression));
});
test("a sustained GPU slowdown fails even if CPU times do not change", () => {
  const rows = fixture();
  rows[1].gpuTiming.elapsedMs.median = rows[3].gpuTiming.elapsedMs.median = 1;
  const failures = compare(rows, "base", "next").filter((r) => r.regression);
  assert.deepEqual(
    failures.map((r) => r.metric),
    ["gpuTiming.elapsedMs.median"],
  );
});
test("intermittent GPU work can exceed the frame budget at p95", () => {
  const rows = fixture();
  rows[1].gpuTiming.elapsedMs.p95 = rows[3].gpuTiming.elapsedMs.p95 = 1;
  const failures = compare(rows, "base", "next").filter((r) => r.regression);
  assert.deepEqual(
    failures.map((r) => r.metric),
    ["gpuTiming.elapsedMs.p95"],
  );
});
test("rejects missing, duplicate and mismatched samples", () => {
  const rows = fixture();
  assert.throws(() => compare(rows.slice(1), "base", "next"), /paired/);
  assert.throws(() => compare([...rows, rows[1]], "base", "next"), /Duplicate/);
  rows[3].browser = "other";
  assert.throws(() => compare(rows, "base", "next"), /mismatched/);
  rows[3].browser = "test";
  rows[3].gpuTiming = {};
  assert.throws(() => compare(rows, "base", "next"), /Incomplete/);
});
