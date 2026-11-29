import { DeveloperError, defined, destroyObject } from "@cesium/core";
import ShaderProgram from "./ShaderProgram.js";

const maximumIdleModules = 16;
const maximumIdleSourceLength = 1024 * 1024;

/**
 * @private
 */
function ShaderCache(context) {
  this._context = context;
  this._shaders = {};
  this._modules = new Map();
  this._idleModules = new Set();
  this._idleSourceLength = 0;
  this._numberOfShaders = 0;
  this._shadersToRelease = {};
}

Object.defineProperties(ShaderCache.prototype, {
  numberOfShaders: {
    get: function () {
      return this._numberOfShaders;
    },
  },
});

/**
     * Returns a shader program from the cache, or creates and caches a new shader program,
     * given the WGSL vertex and fragment shader sources.
     * <p>
     * The difference between this and {@link ShaderCache#getShaderProgram}, is this is used to
     * replace an existing reference to a shader program, which is passed as the first argument.
     * </p>
     *
     * @param {object} options Object with the following properties:
     * @param {ShaderProgram} [options.shaderProgram] The shader program that is being reassigned.
     * @param {string} options.vertexShaderSource The WGSL source for the vertex shader.
     * @param {string} options.fragmentShaderSource The WGSL source for the fragment shader.

     * @returns {ShaderProgram} The cached or newly created shader program.
     *
     *
     * @example
     * this._shaderProgram = context.shaderCache.replaceShaderProgram({
     *     shaderProgram : this._shaderProgram,
     *     vertexShaderSource : vs,
     *     fragmentShaderSource : fs,
     *     attributeLocations : attributeLocations
     * });
     *
     * @see ShaderCache#getShaderProgram
     */
ShaderCache.prototype.replaceShaderProgram = function (options) {
  if (defined(options.shaderProgram)) {
    options.shaderProgram.destroy();
  }

  return this.getShaderProgram(options);
};

ShaderCache.prototype.acquireShaderModule = function (source) {
  let entry = this._modules.get(source);
  if (entry === undefined) {
    entry = {
      module: this._context.device.createShaderModule({ code: source }),
      references: 0,
    };
    this._modules.set(source, entry);
  } else if (this._idleModules.delete(source)) {
    this._idleSourceLength -= source.length;
  }
  entry.references++;
  return entry.module;
};

ShaderCache.prototype.releaseShaderModule = function (source) {
  const entry = this._modules.get(source);
  if (
    entry === undefined ||
    entry.references === 0 ||
    --entry.references !== 0
  ) {
    return;
  }
  if (source.length > maximumIdleSourceLength) {
    this._modules.delete(source);
    return;
  }

  // Streamed tiles can unload briefly before another tile uses the same
  // shader. Retaining recent modules also keeps their shared pipelines usable.
  const idle = this._idleModules;
  idle.add(source);
  this._idleSourceLength += source.length;
  while (
    idle.size > maximumIdleModules ||
    this._idleSourceLength > maximumIdleSourceLength
  ) {
    const oldest = idle.values().next().value;
    idle.delete(oldest);
    this._modules.delete(oldest);
    this._idleSourceLength -= oldest.length;
  }
};

ShaderCache.prototype.getShaderProgram = function (options) {
  if (
    (options.bindGroupLayouts !== undefined ||
      options.getBindGroups !== undefined ||
      options.uniformBinding !== undefined) &&
    options.bindingKey === undefined
  ) {
    throw new DeveloperError(
      "Cached custom shader bindings require a bindingKey.",
    );
  }
  const keyword = JSON.stringify([
    options.vertexShaderSource,
    options.vertexShaderEntryPoint,
    options.fragmentShaderSource,
    options.fragmentShaderEntryPoint,
    options.pickFragmentEntryPoint,
    options.snapFragmentEntryPoint,
    options.oitFragmentEntryPoint,
    options.bindingKey,
    options.textureBindings,
  ]);

  let cachedShader;
  if (defined(this._shaders[keyword])) {
    cachedShader = this._shaders[keyword];

    // No longer want to release this if it was previously released.
    delete this._shadersToRelease[keyword];
  } else {
    const shaderProgram = new ShaderProgram({
      ...options,
      context: this._context,
    });

    cachedShader = {
      cache: this,
      shaderProgram: shaderProgram,
      keyword: keyword,
      derivedKeywords: [],
      count: 0,
    };

    // A shader can't be in more than one cache.
    shaderProgram._cachedShader = cachedShader;
    this._shaders[keyword] = cachedShader;
    ++this._numberOfShaders;
  }

  ++cachedShader.count;
  return cachedShader.shaderProgram;
};

ShaderCache.prototype.replaceDerivedShaderProgram = function (
  shaderProgram,
  keyword,
  options,
) {
  const cachedShader = shaderProgram._cachedShader;
  const derivedKeyword = keyword + cachedShader.keyword;
  const cachedDerivedShader = this._shaders[derivedKeyword];
  if (defined(cachedDerivedShader)) {
    destroyShader(this, cachedDerivedShader);
    const index = cachedShader.derivedKeywords.indexOf(keyword);
    if (index > -1) {
      cachedShader.derivedKeywords.splice(index, 1);
    }
  }

  return this.createDerivedShaderProgram(shaderProgram, keyword, options);
};

ShaderCache.prototype.getDerivedShaderProgram = function (
  shaderProgram,
  keyword,
) {
  const cachedShader = shaderProgram._cachedShader;
  const derivedKeyword = keyword + cachedShader.keyword;
  const cachedDerivedShader = this._shaders[derivedKeyword];
  if (!defined(cachedDerivedShader)) {
    return undefined;
  }

  return cachedDerivedShader.shaderProgram;
};

ShaderCache.prototype.createDerivedShaderProgram = function (
  shaderProgram,
  keyword,
  options,
) {
  const cachedShader = shaderProgram._cachedShader;
  const derivedKeyword = keyword + cachedShader.keyword;

  const derivedShaderProgram = new ShaderProgram({
    ...options,
    context: this._context,
  });

  const derivedCachedShader = {
    cache: this,
    shaderProgram: derivedShaderProgram,
    keyword: derivedKeyword,
    derivedKeywords: [],
    count: 0,
  };

  cachedShader.derivedKeywords.push(keyword);
  derivedShaderProgram._cachedShader = derivedCachedShader;
  this._shaders[derivedKeyword] = derivedCachedShader;
  return derivedShaderProgram;
};

function destroyShader(cache, cachedShader) {
  const derivedKeywords = cachedShader.derivedKeywords;
  const length = derivedKeywords.length;
  for (let i = 0; i < length; ++i) {
    const keyword = derivedKeywords[i] + cachedShader.keyword;
    const derivedCachedShader = cache._shaders[keyword];
    destroyShader(cache, derivedCachedShader);
  }

  delete cache._shaders[cachedShader.keyword];
  cachedShader.shaderProgram.finalDestroy();
}

ShaderCache.prototype.destroyReleasedShaderPrograms = function () {
  const shadersToRelease = this._shadersToRelease;

  for (const keyword in shadersToRelease) {
    if (shadersToRelease.hasOwnProperty(keyword)) {
      const cachedShader = shadersToRelease[keyword];
      destroyShader(this, cachedShader);
      --this._numberOfShaders;
    }
  }

  this._shadersToRelease = {};
};

ShaderCache.prototype.releaseShaderProgram = function (shaderProgram) {
  if (defined(shaderProgram)) {
    const cachedShader = shaderProgram._cachedShader;
    if (cachedShader && --cachedShader.count === 0) {
      this._shadersToRelease[cachedShader.keyword] = cachedShader;
    }
  }
};

ShaderCache.prototype.isDestroyed = function () {
  return false;
};

ShaderCache.prototype.destroy = function () {
  const shaders = this._shaders;
  for (const keyword in shaders) {
    if (shaders.hasOwnProperty(keyword)) {
      shaders[keyword].shaderProgram.finalDestroy();
    }
  }
  this._modules.clear();
  this._idleModules.clear();
  return destroyObject(this);
};
export default ShaderCache;
