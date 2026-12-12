import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const metrics = [
  ["cpuFrameMs.median", 1.25, 0.3],
  ["cpuFrameMs.p95", 1.35, 1],
  ["gpuTiming.elapsedMs.median", 1.3, 0.15],
  ["gpuTiming.elapsedMs.p95", 1.5, 0.5],
  ["interactionMs.median", 1.3, 2],
  ["apiCalls.writeBufferBytes", 1.5, 4096],
  ["apiCalls.createBuffer", 1, 0],
  ["apiCalls.createBindGroup", 1.25, 2],
  ["jsHeap.liveUsedBytes", 1.25, 4 * 1024 * 1024],
];

function median(rows, key) {
  const samples = rows.map((row) =>
    key.split(".").reduce((v, k) => v?.[k], row),
  );
  if (samples.every((v) => v === undefined)) {
    return undefined;
  }
  if (!samples.every(Number.isFinite)) {
    throw new Error(`Incomplete samples for ${key}`);
  }
  samples.sort((a, b) => a - b);
  return (
    (samples[Math.floor((samples.length - 1) / 2)] +
      samples[Math.floor(samples.length / 2)]) /
    2
  );
}

function environment(row) {
  const {
    browser,
    platform,
    architecture,
    build,
    softwareGpu,
    gpu,
    renderer,
    options,
  } = row;
  return {
    browser,
    platform,
    architecture,
    build,
    softwareGpu,
    gpu,
    renderer,
    options,
  };
}

// Compare medians of paired rounds, never individual noisy frames.
export function compare(rows, baseline, candidate) {
  const checkouts = new Set([baseline, candidate]);
  if (checkouts.size !== 2 || !rows.length) {
    throw new Error("Expected two distinct builds");
  }
  const groups = new Map();
  for (const row of rows) {
    if (
      row.error ||
      !checkouts.has(row.checkout) ||
      !row.workload ||
      !Number.isSafeInteger(row.round) ||
      !Number.isFinite(row.cpuFrameMs?.median) ||
      !Number.isFinite(row.cpuFrameMs?.p95)
    ) {
      throw new Error("Missing, failed or unexpected benchmark row");
    }
    let group = groups.get(row.workload);
    if (!group) {
      group = new Map([
        [baseline, new Map()],
        [candidate, new Map()],
      ]);
      groups.set(row.workload, group);
    }
    const runs = group.get(row.checkout);
    if (runs.has(row.round)) {
      throw new Error("Duplicate benchmark round");
    }
    runs.set(row.round, row);
  }
  const results = [];
  for (const [workload, group] of groups) {
    const a = group.get(baseline);
    const b = group.get(candidate);
    if (
      a.size < 3 ||
      a.size !== b.size ||
      ![...a.keys()].every((round) => b.has(round))
    ) {
      throw new Error(`${workload} requires at least three paired rounds`);
    }
    const first = environment(a.values().next().value);
    for (const row of [...a.values(), ...b.values()]) {
      if (!isDeepStrictEqual(first, environment(row))) {
        throw new Error(`${workload} has mismatched environments`);
      }
    }
    for (const [metric, factor, margin] of metrics) {
      const before = median([...a.values()], metric);
      const after = median([...b.values()], metric);
      if (before === undefined && after === undefined) {
        continue;
      }
      if (before === undefined || after === undefined) {
        throw new Error(`Missing ${metric} in one build`);
      }
      const limit = before * factor + margin;
      results.push({
        workload,
        metric,
        before,
        after,
        limit,
        regression: after > limit,
      });
    }
  }
  return results;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [file, base, next] = process.argv.slice(2);
  if (!next) {
    throw new Error(
      "Pass a JSONL results file, baseline checkout and candidate checkout.",
    );
  }
  const rows = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const results = compare(rows, resolve(base), resolve(next));
  console.table(results);
  if (results.some((result) => result.regression)) {
    process.exitCode = 1;
  }
}
