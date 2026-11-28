/* global GPUBufferUsage, GPUMapMode, GPUCommandEncoder, requestAnimationFrame */

export function createGpuTimer(context, passNames) {
  const { device, _gl: gl } = context;
  if (device?.features.has("timestamp-query")) {
    return createWebGpuTimer(device, context, passNames);
  }
  const extension = gl?.getExtension("EXT_disjoint_timer_query_webgl2");
  if (extension) {
    return createWebGlTimer(gl, extension);
  }
  return undefined;
}

function createWebGpuTimer(device, context, passNames) {
  // Allocate once per workload and reuse after each readback. Timestamping is
  // done in its own sampling phase, outside the paced frame measurements.
  const capacity = 512;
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
  return {
    method: "WebGPU pass timestamps",
    async measure(render) {
      const prototype = GPUCommandEncoder.prototype;
      const renderPass = prototype.beginRenderPass;
      const computePass = prototype.beginComputePass;
      let count = 0;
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
      if (count === 0) {
        return undefined;
      }
      const encoder = device.createCommandEncoder();
      const size = count * BigUint64Array.BYTES_PER_ELEMENT;
      encoder.resolveQuerySet(queries, 0, count, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ, 0, size);
      try {
        const times = new BigUint64Array(readback.getMappedRange(0, size));
        let first = times[0];
        let last = times[1];
        let total = 0n;
        const passTimes = new Map();
        const labels = Array.from(observed.values());
        for (let i = 0; i < count; i += 2) {
          const start = times[i];
          const end = times[i + 1];
          if (end < start) {
            return undefined;
          }
          first = start < first ? start : first;
          last = end > last ? end : last;
          total += end - start;
          if (passNames) {
            const name =
              Array.from(labels[i / 2])
                .sort()
                .join("+") || "clear/compute";
            passTimes.set(
              name,
              (passTimes.get(name) ?? 0) + Number(end - start) / 1e6,
            );
          }
        }
        return {
          elapsedMs: Number(last - first) / 1e6,
          passSumMs: Number(total) / 1e6,
          passes: count / 2,
          passTimes,
        };
      } finally {
        readback.unmap();
      }
    },
    destroy() {
      queries.destroy();
      resolve.destroy();
      readback.destroy();
    },
  };
}

function createWebGlTimer(gl, extension) {
  return {
    method: "WebGL disjoint timer query",
    async measure(render) {
      const query = gl.createQuery();
      try {
        // A prior disjoint event invalidates earlier work only.
        gl.getParameter(extension.GPU_DISJOINT_EXT);
        gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
        try {
          render();
        } finally {
          gl.endQuery(extension.TIME_ELAPSED_EXT);
        }
        gl.flush();
        const deadline = performance.now() + 5000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() >= deadline || gl.isContextLost()) {
            return undefined;
          }
          await new Promise(requestAnimationFrame);
        }
        if (gl.getParameter(extension.GPU_DISJOINT_EXT)) {
          return undefined;
        }
        return {
          elapsedMs: gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6,
        };
      } finally {
        gl.deleteQuery(query);
      }
    },
    destroy() {},
  };
}
