/* global GPUBufferUsage, GPUMapMode, GPUCommandEncoder */

export function createGpuTimer(context, passNames, batchSize = 1) {
  const { device, _gl: gl } = context;
  if (device?.features.has("timestamp-query")) {
    return createWebGpuTimer(device, context, passNames, batchSize);
  }
  const extension = gl?.getExtension("EXT_disjoint_timer_query_webgl2");
  if (extension) {
    return createWebGlTimer(gl, extension, batchSize);
  }
  return undefined;
}

function createWebGpuTimer(device, context, passNames, batchSize) {
  // Allocate once per workload and reuse after each readback. Timestamping is
  // done in its own sampling phase, outside the paced frame measurements.
  const capacity = 512 * batchSize;
  const storage = {
    size: capacity * BigUint64Array.BYTES_PER_ELEMENT,
  };
  const queries = device.createQuerySet({ type: "timestamp", count: capacity });
  const resolve = device.createBuffer({
    ...storage,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const readback = device.createBuffer({
    ...storage,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const names = new Map(
    Object.entries(passNames ?? {}).map(([name, value]) => [value, name]),
  );
  function record(render, firstQuery) {
    const prototype = GPUCommandEncoder.prototype;
    const renderPass = prototype.beginRenderPass;
    const computePass = prototype.beginComputePass;
    let count = firstQuery;
    const observed = new Map();
    const draw = context.draw;
    function attachTimestamps(beginPass) {
      return function (descriptor) {
        if (descriptor?.timestampWrites || count + 2 > capacity) {
          throw new Error("Cannot attach timestamps to this pass.");
        }
        const beginningOfPassWriteIndex = count++;
        const endOfPassWriteIndex = count++;
        const pass = beginPass.call(this, {
          ...descriptor,
          timestampWrites: {
            querySet: queries,
            beginningOfPassWriteIndex,
            endOfPassWriteIndex,
          },
        });
        if (passNames) {
          observed.set(pass, new Set());
        }
        return pass;
      };
    }
    prototype.beginRenderPass = attachTimestamps(renderPass);
    prototype.beginComputePass = attachTimestamps(computePass);
    if (passNames) {
      context.draw = function (command, passState) {
        draw.call(this, command, passState);
        const owner = command.owner?.constructor?.name;
        const entryPoint = command.shaderProgram?.fragmentShaderEntryPoint;
        const name =
          names.get(command.pass) ??
          (owner ? `${owner}/${entryPoint ?? "draw"}` : "renderer");
        observed.get(this._pass)?.add(name);
      };
    }
    try {
      render();
    } finally {
      prototype.beginRenderPass = renderPass;
      prototype.beginComputePass = computePass;
      if (passNames) {
        delete context.draw;
      }
    }
    return {
      firstQuery,
      endQuery: count,
      labels: passNames ? Array.from(observed.values()) : undefined,
    };
  }

  async function measureFrames(render, frameCount, nextFrame) {
    const frames = [];
    let count = 0;
    for (let i = 0; i < frameCount; i++) {
      if (nextFrame !== undefined) {
        await nextFrame();
      }
      const frame = record(render, count);
      count = frame.endQuery;
      if (frame.firstQuery !== frame.endQuery) {
        frames.push(frame);
      }
    }
    if (count === 0) {
      return [];
    }

    // A single resolve/readback for the group avoids synchronizing with the
    // browser GPU process between every paced frame.
    const encoder = device.createCommandEncoder();
    const size = count * BigUint64Array.BYTES_PER_ELEMENT;
    encoder.resolveQuerySet(queries, 0, count, resolve, 0);
    encoder.copyBufferToBuffer(resolve, 0, readback, 0, size);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ, 0, size);
    try {
      const times = new BigUint64Array(readback.getMappedRange(0, size));
      return frames.map(({ firstQuery, endQuery, labels }) =>
        summarizeWebGpuFrame(times.subarray(firstQuery, endQuery), labels),
      );
    } finally {
      readback.unmap();
    }
  }

  return {
    method: "WebGPU pass timestamps",
    batchSize,
    measureFrames,
    destroy() {
      queries.destroy();
      resolve.destroy();
      readback.destroy();
    },
  };
}

function summarizeWebGpuFrame(times, labels) {
  let first = times[0];
  let last = times[1];
  let total = 0n;
  const passTimes = new Map();
  const trace = labels ? [] : undefined;
  for (let i = 0; i < times.length; i += 2) {
    const start = times[i];
    const end = times[i + 1];
    if (end < start) {
      return undefined;
    }
    first = start < first ? start : first;
    last = end > last ? end : last;
    total += end - start;
    if (labels) {
      const name =
        Array.from(labels[i / 2])
          .sort()
          .join("+") || "clear/compute";
      const durationMs = Number(end - start) / 1e6;
      passTimes.set(name, (passTimes.get(name) ?? 0) + durationMs);
      trace.push({ name, start, durationMs });
    }
  }
  return {
    elapsedMs: Number(last - first) / 1e6,
    passSumMs: Number(total) / 1e6,
    passes: times.length / 2,
    passTimes,
    trace: trace?.map(({ name, start, durationMs }) => ({
      name,
      startMs: Number(start - first) / 1e6,
      durationMs,
    })),
  };
}

function createWebGlTimer(gl, extension, batchSize) {
  const queries = Array.from({ length: batchSize }, () => gl.createQuery());
  return {
    method: "WebGL disjoint timer query",
    batchSize,
    async measureFrames(render, frameCount, nextFrame) {
      const batch = queries.slice(0, frameCount);
      // Like WebGPU, submit one frame per callback and wait for results only
      // after submitting the entire batch.
      gl.getParameter(extension.GPU_DISJOINT_EXT);
      for (const query of batch) {
        await nextFrame();
        if (gl.isContextLost()) {
          return [];
        }
        gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
        try {
          render();
        } finally {
          gl.endQuery(extension.TIME_ELAPSED_EXT);
        }
      }
      gl.flush();
      const deadline = performance.now() + 5000;
      while (
        !batch.every((query) =>
          gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE),
        )
      ) {
        if (performance.now() >= deadline || gl.isContextLost()) {
          return [];
        }
        await nextFrame();
      }
      if (gl.getParameter(extension.GPU_DISJOINT_EXT)) {
        return [];
      }
      return batch.map((query) => ({
        elapsedMs: gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6,
      }));
    },
    destroy() {
      for (const query of queries) {
        gl.deleteQuery(query);
      }
    },
  };
}
