import { DeveloperError, createGuid } from "@cesium/core";
import BindGroupCache from "./BindGroupCache.js";

/**
 * WGSL stages and resource bindings shared by a family of render pipelines.
 * @private
 */
class ShaderProgram {
  constructor(options) {
    const {
      context,
      vertexShaderSource,
      fragmentShaderSource,
      bindGroupLayouts,
      getBindGroups,
      textureBindings,
      uniformBinding,
    } = options;
    if (
      typeof vertexShaderSource !== "string" ||
      (fragmentShaderSource !== undefined &&
        typeof fragmentShaderSource !== "string")
    ) {
      throw new DeveloperError(
        "ShaderProgram requires WGSL stage source strings.",
      );
    }

    this.id = createGuid();
    this._options = options;
    this.vertexShaderSource = vertexShaderSource;
    this.fragmentShaderSource = fragmentShaderSource;
    this.vertexShaderEntryPoint = options.vertexShaderEntryPoint ?? "main";
    this.fragmentShaderEntryPoint = options.fragmentShaderEntryPoint ?? "main";
    this.vertexAttributeLocations = options.vertexAttributeLocations;
    this.oitFragmentEntryPoint = options.oitFragmentEntryPoint;
    this.pointCloudQuads = options.pointCloudQuads ?? false;
    const createModule = options.shareModules
      ? (code) => context.shaderCache.acquireShaderModule(code)
      : (code) => context.device.createShaderModule({ code });
    this.vertexModule = createModule(vertexShaderSource);
    this.fragmentModule =
      fragmentShaderSource === undefined
        ? undefined
        : fragmentShaderSource === vertexShaderSource
          ? this.vertexModule
          : createModule(fragmentShaderSource);
    this.layout =
      bindGroupLayouts === undefined
        ? "auto"
        : context.device.createPipelineLayout({ bindGroupLayouts });
    this.getBindGroups = getBindGroups;
    this.getAdditionalBindGroups = options.getAdditionalBindGroups;
    this.prepareBindings = options.prepareBindings;
    if (
      getBindGroups === undefined &&
      (textureBindings !== undefined || uniformBinding !== undefined)
    ) {
      const pipelineBindings = new WeakMap();
      const uniformBindings =
        uniformBinding === undefined ? undefined : new BindGroupCache();
      this.getBindGroups = (pipeline, command, context) => {
        const entries = [];
        for (const binding of textureBindings ?? []) {
          const name = typeof binding === "string" ? binding : binding.texture;
          const texture = command.uniformMap[name]();
          entries.push({ binding: entries.length, resource: texture.view });
          if (binding.sampler) {
            entries.push({
              binding: entries.length,
              resource: texture.gpuSampler,
            });
          }
        }
        if (uniformBinding !== undefined) {
          entries.push({
            binding: entries.length,
            resource: context.allocateUniformBuffer(
              uniformBinding(command.uniformMap, context),
            ),
          });
          return [
            uniformBindings.get(context.device, pipeline, command, entries),
          ];
        }
        let cached = pipelineBindings.get(pipeline);
        if (cached === undefined) {
          cached = { layout: pipeline.getBindGroupLayout(0) };
          pipelineBindings.set(pipeline, cached);
        }
        if (
          cached.entries?.length === entries.length &&
          entries.every(
            ({ resource }, index) =>
              resource === cached.entries[index].resource,
          )
        ) {
          return [cached.bindGroup];
        }
        const bindGroup = context.device.createBindGroup({
          layout: cached.layout,
          entries,
        });
        cached.entries = entries;
        cached.bindGroup = bindGroup;
        return [bindGroup];
      };
    }
  }

  static fromCache(options) {
    return options.context.shaderCache.getShaderProgram(options);
  }

  static replaceCache(options) {
    return options.context.shaderCache.replaceShaderProgram(options);
  }

  getProgramForDraw(command, context) {
    const { getBindGroups, textureBindings, uniformBinding, bindGroupLayouts } =
      this._options;
    if (
      context.textureFloatLinear ||
      getBindGroups !== undefined ||
      bindGroupLayouts !== undefined ||
      textureBindings === undefined
    ) {
      return this;
    }

    const textures = textureBindings.map((binding) => {
      const name = typeof binding === "string" ? binding : binding.texture;
      return command.uniformMap[name]();
    });
    const unfilterable = textures.map((texture) =>
      /^(r|rg|rgba)32float$/.test(texture?.format),
    );
    if (!unfilterable.some((value, i) => value && textureBindings[i].sampler)) {
      return this;
    }

    const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const entries = [];
    for (const [index, texture] of textures.entries()) {
      const format = texture.format;
      const sampleType = unfilterable[index]
        ? "unfilterable-float"
        : format.startsWith("depth")
          ? "depth"
          : format.endsWith("uint")
            ? "uint"
            : format.endsWith("sint")
              ? "sint"
              : "float";
      const viewDimension =
        texture._viewDescriptor?.dimension ?? texture.gpuTexture.dimension;
      entries.push({
        binding: entries.length,
        visibility,
        texture: {
          sampleType,
          viewDimension,
          multisampled: texture.sampleCount > 1,
        },
      });
      if (textureBindings[index].sampler) {
        entries.push({
          binding: entries.length,
          visibility,
          sampler: {
            type: unfilterable[index] ? "non-filtering" : "filtering",
          },
        });
      }
    }
    if (uniformBinding !== undefined) {
      entries.push({
        binding: entries.length,
        visibility,
        buffer: { type: "uniform" },
      });
    }
    return this.getProgramForBindingLayout(context, entries);
  }

  getProgramForBindingLayout(context, entries) {
    const key = JSON.stringify(entries);
    this._floatTextureVariants ??= new Map();
    let program = this._floatTextureVariants.get(key);
    if (program === undefined) {
      program = new ShaderProgram({
        ...this._options,
        bindGroupLayouts: [
          context.device.createBindGroupLayout({ entries }),
          ...(this._options.additionalBindingLayouts ?? []).map((entries) =>
            context.device.createBindGroupLayout({ entries }),
          ),
        ],
        prepareBindings: undefined,
      });
      this._floatTextureVariants.set(key, program);
    }
    return program;
  }

  getPickProgram() {
    const entryPoint = this._options.pickFragmentEntryPoint;
    if (this._pickProgram === undefined && entryPoint !== undefined) {
      this._pickProgram = new ShaderProgram({
        ...this._options,
        fragmentShaderEntryPoint: entryPoint,
        pickFragmentEntryPoint: undefined,
      });
    }
    return this._pickProgram;
  }

  getSnapProgram() {
    const entryPoint = this._options.snapFragmentEntryPoint;
    if (this._snapProgram === undefined && entryPoint !== undefined) {
      this._snapProgram = new ShaderProgram({
        ...this._options,
        fragmentShaderEntryPoint: entryPoint,
        snapFragmentEntryPoint: undefined,
      });
    }
    return this._snapProgram;
  }

  getMetadataPickProgram(info) {
    return this._options.createMetadataPickProgram?.(this, info);
  }

  getOitProgram() {
    const entryPoint = this.oitFragmentEntryPoint;
    if (this._oitProgram === undefined && entryPoint !== undefined) {
      this._oitProgram = new ShaderProgram({
        ...this._options,
        fragmentShaderEntryPoint: entryPoint,
        oitFragmentEntryPoint: undefined,
      });
    }
    return this._oitProgram;
  }

  getDerivedProgram(key, overrides) {
    this._derivedPrograms ??= new Map();
    let program = this._derivedPrograms.get(key);
    if (program === undefined) {
      const prepareBindings =
        overrides.getBindGroups === undefined ||
        overrides.getBindGroups === this.getBindGroups
          ? this.prepareBindings
          : undefined;
      program = new ShaderProgram({
        ...this._options,
        prepareBindings,
        ...overrides,
      });
      this._derivedPrograms.set(key, program);
    }
    return program;
  }

  isDestroyed() {
    return this._destroyed === true;
  }

  destroy() {
    const entry = this._cachedShader;
    if (entry !== undefined) {
      entry.cache.releaseShaderProgram(this);
    } else {
      this.finalDestroy();
    }
  }

  finalDestroy() {
    const options = this._options;
    const cache = options?.context.shaderCache;
    if (options?.shareModules && !cache.isDestroyed()) {
      cache.releaseShaderModule(this.vertexShaderSource);
      if (
        this.fragmentModule !== undefined &&
        this.fragmentModule !== this.vertexModule
      ) {
        cache.releaseShaderModule(this.fragmentShaderSource);
      }
    }
    for (const program of this._derivedPrograms?.values() ?? []) {
      program.finalDestroy();
    }
    this._derivedPrograms?.clear();
    for (const program of this._floatTextureVariants?.values() ?? []) {
      program.finalDestroy();
    }
    this._floatTextureVariants?.clear();
    this._destroyed = true;
    this.vertexModule = undefined;
    this.fragmentModule = undefined;
    this.getBindGroups = undefined;
    this.prepareBindings = undefined;
    this._cachedShader = undefined;
    this._pickProgram?.finalDestroy();
    this._pickProgram = undefined;
    this._snapProgram?.finalDestroy();
    this._snapProgram = undefined;
    this._oitProgram?.finalDestroy();
    this._oitProgram = undefined;
    this._options = undefined;
  }
}

export default ShaderProgram;
