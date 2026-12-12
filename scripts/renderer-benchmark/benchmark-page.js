/* global window, document, requestAnimationFrame */

import { createGpuTimer } from "./gpu-timing.js";
import { workloads } from "./workloads.js";

function summarize(samples) {
  if (samples.length === 0) {
    return undefined;
  }
  samples.sort((a, b) => a - b);
  return {
    samples: samples.length,
    median: samples[Math.floor((samples.length - 1) * 0.5)],
    p95: samples[Math.floor((samples.length - 1) * 0.95)],
    p99: samples[Math.floor((samples.length - 1) * 0.99)],
  };
}

async function countCalls(methods, action) {
  const calls = {};
  const originals = [];
  try {
    for (const [target, name] of methods) {
      const original = target[name];
      originals.push([target, name, original]);
      calls[name] = 0;
      target[name] = function (...args) {
        calls[name]++;
        if (name === "writeBuffer") {
          const data = args[2];
          const elementBytes = data.BYTES_PER_ELEMENT ?? 1;
          const count =
            args[4] ?? data.byteLength / elementBytes - (args[3] ?? 0);
          calls.writeBufferBytes =
            (calls.writeBufferBytes ?? 0) + count * elementBytes;
        }
        return original.apply(this, args);
      };
    }
    await action();
    return calls;
  } finally {
    for (const [target, name, original] of originals) {
      target[name] = original;
    }
  }
}

function assetRequests(excludeBefore) {
  const entries = performance
    .getEntriesByType("resource")
    .filter(({ startTime }) => startTime >= excludeBefore);
  return {
    requests: entries.length,
    transferredBytes: entries.reduce(
      (sum, entry) => sum + entry.transferSize,
      0,
    ),
    decodedBytes: entries.reduce(
      (sum, entry) => sum + entry.decodedBodySize,
      0,
    ),
    requestsWallSpanMs:
      entries.length === 0
        ? 0
        : Math.max(...entries.map(({ responseEnd }) => responseEnd)) -
          Math.min(...entries.map(({ startTime }) => startTime)),
  };
}

async function measureObjectPicks(context, webgpu, fixture, samples, profile) {
  const elapsed = [];
  const phases = profile ? [] : undefined;
  const originals = [];
  let sample;

  function observe(target, method, start, end) {
    const original = target[method];
    originals.push([target, method, original]);
    target[method] = function (...args) {
      if (sample !== undefined && start !== undefined) {
        sample[start] = performance.now() - sample.start;
      }
      try {
        return original.apply(this, args);
      } finally {
        if (sample !== undefined && end !== undefined) {
          sample[end] = performance.now() - sample.start;
        }
      }
    };
  }

  if (profile) {
    if (webgpu) {
      observe(context, "readPixels", "readbackStart");
      observe(context.device.queue, "submit", undefined, "submitted");
      observe(globalThis.GPUBuffer.prototype, "mapAsync", "mapRequested");
    } else {
      observe(context._gl, "readPixels", "readbackStart", "readbackFinished");
    }
  }

  try {
    for (let i = 0; i < samples; i++) {
      const start = performance.now();
      sample = profile ? { start } : undefined;
      await fixture.interaction();
      const total = performance.now() - start;
      elapsed.push(total);
      if (profile) {
        delete sample.start;
        phases.push({ ...sample, total });
        sample = undefined;
      }
      await new Promise(requestAnimationFrame);
    }
  } finally {
    for (const [target, method, original] of originals) {
      target[method] = original;
    }
  }
  return { elapsed, phases };
}

export async function run({
  workload,
  warmup,
  samples,
  gpuSamples,
  gpuBatch,
  rawTimings,
  width,
  height,
  profile,
  fixedCamera,
  gpuCulling,
  gpuSparseUpdates,
  gpuSplatSort,
}) {
  const C = window.Cesium;
  const webgpu = typeof C.Scene.create === "function";
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const adapterStart = performance.now();
  const adapter = webgpu ? await navigator.gpu.requestAdapter() : undefined;
  const adapterProbeMs = webgpu ? performance.now() - adapterStart : undefined;
  const useTimestamps = adapter?.features.has("timestamp-query");
  const options = {
    canvas,
    msaaSamples: 1,
    contextOptions: webgpu
      ? {
          gpuSparseUpdates,
          gpuSplatSort,
          deviceDescriptor: {
            requiredFeatures: useTimestamps ? ["timestamp-query"] : [],
          },
        }
      : undefined,
  };
  const sceneStart = performance.now();
  const scene = webgpu ? await C.Scene.create(options) : new C.Scene(options);
  const sceneInitializationMs = performance.now() - sceneStart;
  // Keep the scene alive for the driver to sample the page's JS heap.
  window.benchmarkScene = scene;
  scene.rethrowRenderErrors = true;
  const { device, _gl: gl } = scene.context;
  const renderErrors = [];
  device?.addEventListener("uncapturederror", ({ error }) => {
    renderErrors.push(error.message);
  });
  const finish = webgpu
    ? () => device.queue.onSubmittedWorkDone()
    : () => gl.finish();
  const startDate = C.JulianDate.fromIso8601("2026-06-01T12:00:00Z");
  const date = new C.JulianDate();
  const benchmarkStart = performance.now();
  const fixture = await workloads[workload](C, scene, { profile, gpuCulling });
  const setupMs = performance.now() - benchmarkStart;
  let frame = 0;

  function render(animate) {
    if (animate) {
      fixture.update?.(frame);
    }
    if (animate && !fixedCamera) {
      if (fixture.move) {
        fixture.move(frame);
      } else {
        scene.camera.lookRight(frame % 2 === 0 ? 0.001 : -0.001);
      }
    }
    scene.initializeFrame();
    scene.render(C.JulianDate.addSeconds(startDate, frame / 60, date));
    frame++;
  }

  const nextFrame = () => new Promise(requestAnimationFrame);
  if (profile) {
    window.benchmarkProfileFrames = async () => {
      for (let i = 0; i < 100; i++) {
        await nextFrame();
        render(true);
      }
      await finish();
    };
  }
  const hasCommands = () => scene.frameState.commandList.length > 0;
  let firstDrawSubmittedMs;
  let navigationToFirstDrawGpuFinishedMs;
  const deadline = performance.now() + 15000;
  let ready;
  do {
    await nextFrame();
    render(false);
    if (hasCommands()) {
      if (firstDrawSubmittedMs === undefined) {
        firstDrawSubmittedMs = performance.now() - benchmarkStart;
        await finish();
        navigationToFirstDrawGpuFinishedMs = performance.now();
      }
    }
    ready = hasCommands() && (fixture.ready?.() ?? true);
  } while (!ready && performance.now() < deadline);
  if (!ready) {
    throw new Error(`Timed out waiting for visible commands in ${workload}.`);
  }
  await finish();
  const navigationToReadyMs = performance.now();
  const readyMs = navigationToReadyMs - benchmarkStart;
  const scriptLoadMs = performance.measure(
    "cesium-script",
    "cesium-script-start",
    "cesium-script-loaded",
  ).duration;
  const loading = {
    scriptLoadMs,
    adapterProbeMs,
    navigationToFirstDrawGpuFinishedMs,
    navigationToReadyMs,
    sceneInitializationMs,
    setupMs,
    firstDrawSubmittedMs,
    readyMs,
    ...fixture.assets?.(),
    ...assetRequests(benchmarkStart),
  };

  for (let i = 0; i < warmup; i++) {
    await nextFrame();
    render(true);
  }
  await finish();

  const cpu = [];
  const intervals = [];
  const cpuCommandCounts = profile ? [] : undefined;
  let previousRaf;
  for (let i = 0; i < samples; i++) {
    const raf = await nextFrame();
    if (previousRaf !== undefined) {
      intervals.push(raf - previousRaf);
    }
    previousRaf = raf;
    const trace = fixture.beginFrameTrace?.(frame);
    const start = performance.now();
    render(true);
    const elapsed = performance.now() - start;
    cpu.push(elapsed);
    fixture.endFrameTrace?.(
      trace,
      elapsed,
      scene.frameState.commandList.length,
    );
    cpuCommandCounts?.push(scene.frameState.commandList.length);
  }
  await finish();
  const commands = scene.frameState.commandList.length;
  if (!commands) {
    throw new Error(`${workload} stopped generating visible commands.`);
  }

  const timer =
    gpuSamples > 0
      ? createGpuTimer(scene.context, profile ? C.Pass : undefined, gpuBatch)
      : undefined;
  const elapsed = [];
  const passSum = [];
  const passes = [];
  const gpuPassSamples = new Map();
  const gpuTraces = profile ? [] : undefined;
  try {
    if (timer) {
      const batchSize = timer.batchSize;
      for (let i = 0; i < gpuSamples; i += batchSize) {
        const results = await timer.measureFrames(
          () => render(true),
          Math.min(batchSize, gpuSamples - i),
          nextFrame,
        );
        for (const result of results) {
          if (result === undefined) {
            continue;
          }
          elapsed.push(result.elapsedMs);
          if (result.trace !== undefined) {
            gpuTraces.push({
              elapsedMs: result.elapsedMs,
              passes: result.trace,
            });
          }
          if (result.passSumMs !== undefined) {
            passSum.push(result.passSumMs);
            passes.push(result.passes);
            for (const [name, ms] of result.passTimes ?? []) {
              if (!gpuPassSamples.has(name)) {
                gpuPassSamples.set(name, []);
              }
              gpuPassSamples.get(name).push(ms);
            }
          }
        }
      }
    }
  } finally {
    timer?.destroy();
  }

  const objectPicks = fixture.interaction
    ? await measureObjectPicks(scene.context, webgpu, fixture, samples, profile)
    : undefined;
  const depthInteractionMs = [];
  if (fixture.depthInteraction) {
    for (let i = 0; i < samples; i++) {
      // A fresh frame invalidates the position cache before each measurement.
      await nextFrame();
      render(false);
      await finish();
      const start = performance.now();
      await fixture.depthInteraction();
      depthInteractionMs.push(performance.now() - start);
    }
  }

  const methods = webgpu
    ? [
        [device, "createBuffer"],
        [device, "createTexture"],
        [device, "createBindGroup"],
        [device, "createRenderPipeline"],
        [device, "createRenderPipelineAsync"],
        [device.queue, "writeBuffer"],
        [device.queue, "writeTexture"],
        [device.queue, "submit"],
      ]
    : [
        [gl, "createBuffer"],
        [gl, "createTexture"],
        [gl, "bufferData"],
        [gl, "bufferSubData"],
        [gl, "drawElements"],
        [gl, "drawElementsInstanced"],
        [gl, "drawArrays"],
        [gl, "drawArraysInstanced"],
        [gl, "useProgram"],
      ];
  await nextFrame();
  const passEncoder = globalThis.GPURenderPassEncoder?.prototype;
  if (webgpu && passEncoder !== undefined) {
    methods.push([globalThis.GPUCommandEncoder.prototype, "beginRenderPass"]);
    methods.push([globalThis.GPUCommandEncoder.prototype, "beginComputePass"]);
    methods.push([
      globalThis.GPUComputePassEncoder.prototype,
      "dispatchWorkgroups",
    ]);
    for (const name of [
      "drawIndirect",
      "setVertexBuffer",
      "setScissorRect",
      "setBlendConstant",
    ]) {
      methods.push([passEncoder, name]);
    }
  }
  const apiCalls = await countCalls(methods, async () => {
    render(true);
    await finish();
  });
  // Splat sorting is throttled. One frame of counters may miss every sort.
  // Collect several frames separately without perturbing the timing samples.
  let computeActivity;
  if (webgpu && workload === "rotating-splats") {
    const frames = 12;
    const calls = await countCalls(methods, async () => {
      for (let i = 0; i < frames; i++) {
        await nextFrame();
        render(true);
      }
      await finish();
    });
    computeActivity = {
      frames,
      passes: calls.beginComputePass,
      dispatches: calls.dispatchWorkgroups,
    };
  }
  let interactionApiCalls;
  if (fixture.interaction) {
    await nextFrame();
    interactionApiCalls = await countCalls(methods, () =>
      fixture.interaction(),
    );
  }
  if (renderErrors.length > 0) {
    throw new Error(renderErrors.join("\n"));
  }
  const glInfo = gl?.getExtension("WEBGL_debug_renderer_info");
  const gpu = webgpu
    ? {
        vendor: device.adapterInfo.vendor,
        architecture: device.adapterInfo.architecture,
        device: device.adapterInfo.device,
        isFallback: device.adapterInfo.isFallbackAdapter,
        float32Filterable: device.features.has("float32-filterable"),
      }
    : glInfo && gl.getParameter(glInfo.UNMASKED_RENDERER_WEBGL);
  return {
    renderer: webgpu ? "WebGPU" : "WebGL",
    crossOriginIsolated: globalThis.crossOriginIsolated,
    gpu,
    commands,
    msaaSamples: scene.msaaSamples,
    loading,
    streaming: fixture.streamMetrics?.(),
    cpuSamplesMs: profile || rawTimings ? cpu.slice() : undefined,
    cpuCommandCounts,
    cpuFrameMs: summarize(cpu),
    rafIntervalMs: summarize(intervals),
    pacedFps:
      intervals.length > 0
        ? (1000 * intervals.length) /
          intervals.reduce((sum, delta) => sum + delta, 0)
        : undefined,
    gpuTiming: {
      method: timer?.method ?? "unavailable",
      requestedSamples: gpuSamples,
      readbackBatchSize: timer?.batchSize,
      elapsedSamplesMs: profile || rawTimings ? elapsed.slice() : undefined,
      elapsedMs: summarize(elapsed),
      passSumMs: summarize(passSum),
      passCount: summarize(passes),
      traces: gpuTraces,
      passTimes: profile
        ? Object.fromEntries(
            Array.from(gpuPassSamples, ([name, times]) => [
              name,
              summarize(times),
            ]),
          )
        : undefined,
    },
    interactionMs: objectPicks && summarize(objectPicks.elapsed),
    interactionPhasesMs: objectPicks?.phases,
    depthInteractionMs: summarize(depthInteractionMs),
    apiCalls,
    computeActivity,
    interactionApiCalls,
  };
}
