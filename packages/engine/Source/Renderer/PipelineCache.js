/**
 * Caches pipelines by shader program and the immutable state of a draw.
 * @private
 */
class PipelineCache {
  constructor(device) {
    this._device = device;
    this._programs = new WeakMap();
    this._sharedStages = new WeakMap();
    this._vertexLayouts = new WeakMap();
    this._vertexLayoutKeys = new Map();
  }

  getVertexLayoutKey(layout) {
    let key = this._vertexLayouts.get(layout);
    if (key === undefined) {
      const descriptor = JSON.stringify(layout);
      const keys = this._vertexLayoutKeys;
      key = keys.get(descriptor);
      if (key === undefined) {
        key = keys.size;
        keys.set(descriptor, key);
      }
      this._vertexLayouts.set(layout, key);
    }
    return key;
  }

  _getPipelines(program) {
    if (program.layout !== "auto") {
      return new Map();
    }
    const { vertexModule, fragmentModule = vertexModule } = program;
    let vertex = this._sharedStages.get(vertexModule);
    if (vertex === undefined) {
      vertex = new WeakMap();
      this._sharedStages.set(vertexModule, vertex);
    }
    let entryPoints = vertex.get(fragmentModule);
    if (entryPoints === undefined) {
      entryPoints = new Map();
      vertex.set(fragmentModule, entryPoints);
    }
    const fragment =
      program.fragmentModule === undefined
        ? ""
        : program.fragmentShaderEntryPoint;
    const key = `${program.vertexShaderEntryPoint}:${fragment}`;
    let pipelines = entryPoints.get(key);
    if (pipelines === undefined) {
      pipelines = new Map();
      entryPoints.set(key, pipelines);
    }
    return pipelines;
  }

  getPipeline(program, createState, key) {
    let pipelines = this._programs.get(program);
    if (pipelines === undefined) {
      pipelines = this._getPipelines(program);
      this._programs.set(program, pipelines);
    }

    if (key !== undefined) {
      const cached = pipelines.get(key);
      if (cached !== undefined) {
        return cached;
      }
    }

    const state = createState();
    const descriptorKey = JSON.stringify(state);
    let pipeline = pipelines.get(descriptorKey);
    if (pipeline === undefined) {
      pipeline = this._device.createRenderPipeline({
        layout: program.layout,
        vertex: {
          module: program.vertexModule,
          entryPoint: program.vertexShaderEntryPoint,
          buffers: state.buffers,
        },
        fragment:
          program.fragmentModule === undefined
            ? undefined
            : {
                module: program.fragmentModule,
                entryPoint: program.fragmentShaderEntryPoint,
                targets: state.targets,
              },
        primitive: state.primitive,
        depthStencil: state.depthStencil,
        multisample: { count: state.sampleCount, mask: state.sampleMask },
      });
      pipelines.set(descriptorKey, pipeline);
    }
    if (key !== undefined) {
      pipelines.set(key, pipeline);
    }
    return pipeline;
  }
}

export default PipelineCache;
