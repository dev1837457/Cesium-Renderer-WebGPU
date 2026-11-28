import { Check, DeveloperError, Frozen, defined } from "@cesium/core";
import TextureMagnificationFilter from "./TextureMagnificationFilter.js";
import TextureMinificationFilter from "./TextureMinificationFilter.js";
import TextureWrap from "./TextureWrap.js";

/**
 * @private
 */
function Sampler(options) {
  options = options ?? Frozen.EMPTY_OBJECT;

  const {
    wrapR = TextureWrap.CLAMP_TO_EDGE,
    wrapS = TextureWrap.CLAMP_TO_EDGE,
    wrapT = TextureWrap.CLAMP_TO_EDGE,
    minificationFilter = TextureMinificationFilter.LINEAR,
    magnificationFilter = TextureMagnificationFilter.LINEAR,
    maximumAnisotropy = 1.0,
  } = options;

  //>>includeStart('debug', pragmas.debug);
  if (!TextureWrap.validate(wrapR)) {
    throw new DeveloperError("Invalid sampler.wrapR.");
  }

  if (!TextureWrap.validate(wrapS)) {
    throw new DeveloperError("Invalid sampler.wrapS.");
  }

  if (!TextureWrap.validate(wrapT)) {
    throw new DeveloperError("Invalid sampler.wrapT.");
  }

  if (!TextureMinificationFilter.validate(minificationFilter)) {
    throw new DeveloperError("Invalid sampler.minificationFilter.");
  }

  if (!TextureMagnificationFilter.validate(magnificationFilter)) {
    throw new DeveloperError("Invalid sampler.magnificationFilter.");
  }

  Check.typeOf.number.greaterThanOrEquals(
    "maximumAnisotropy",
    maximumAnisotropy,
    1.0,
  );
  //>>includeEnd('debug');

  this._wrapR = wrapR;
  this._wrapS = wrapS;
  this._wrapT = wrapT;
  this._minificationFilter = minificationFilter;
  this._magnificationFilter = magnificationFilter;
  this._maximumAnisotropy = maximumAnisotropy;
}

Object.defineProperties(Sampler.prototype, {
  wrapR: {
    get: function () {
      return this._wrapR;
    },
  },
  wrapS: {
    get: function () {
      return this._wrapS;
    },
  },
  wrapT: {
    get: function () {
      return this._wrapT;
    },
  },
  minificationFilter: {
    get: function () {
      return this._minificationFilter;
    },
  },
  magnificationFilter: {
    get: function () {
      return this._magnificationFilter;
    },
  },
  maximumAnisotropy: {
    get: function () {
      return this._maximumAnisotropy;
    },
  },
});

const addressModes = {
  [TextureWrap.CLAMP_TO_EDGE]: "clamp-to-edge",
  [TextureWrap.REPEAT]: "repeat",
  [TextureWrap.MIRRORED_REPEAT]: "mirror-repeat",
};
const samplersByDevice = new WeakMap();

Sampler.prototype.getGpuSampler = function (device) {
  let cache = samplersByDevice.get(device);
  if (cache === undefined) {
    cache = { bySampler: new WeakMap(), byDescriptor: new Map() };
    samplersByDevice.set(device, cache);
  }
  const cached = cache.bySampler.get(this);
  if (cached !== undefined) {
    return cached;
  }

  const Filter = TextureMinificationFilter;
  const minificationFilter = this.minificationFilter;
  const minFilter = [
    Filter.LINEAR,
    Filter.LINEAR_MIPMAP_NEAREST,
    Filter.LINEAR_MIPMAP_LINEAR,
  ].includes(minificationFilter)
    ? "linear"
    : "nearest";
  const mipmapFilter = [
    Filter.NEAREST_MIPMAP_LINEAR,
    Filter.LINEAR_MIPMAP_LINEAR,
  ].includes(minificationFilter)
    ? "linear"
    : "nearest";
  const magFilter =
    this.magnificationFilter === TextureMagnificationFilter.LINEAR
      ? "linear"
      : "nearest";
  const descriptor = {
    addressModeU: addressModes[this.wrapS],
    addressModeV: addressModes[this.wrapT],
    addressModeW: addressModes[this.wrapR],
    minFilter,
    magFilter,
    mipmapFilter,
    lodMaxClamp: [Filter.NEAREST, Filter.LINEAR].includes(minificationFilter)
      ? 0
      : 32,
    maxAnisotropy:
      minFilter === "linear" &&
      magFilter === "linear" &&
      mipmapFilter === "linear"
        ? Math.min(16, Math.floor(this.maximumAnisotropy))
        : 1,
  };
  const key = JSON.stringify(descriptor);
  let sampler = cache.byDescriptor.get(key);
  if (sampler === undefined) {
    sampler = device.createSampler(descriptor);
    cache.byDescriptor.set(key, sampler);
  }
  cache.bySampler.set(this, sampler);
  return sampler;
};

Sampler.equals = function (left, right) {
  return (
    left === right ||
    (defined(left) &&
      defined(right) &&
      left._wrapR === right._wrapR &&
      left._wrapS === right._wrapS &&
      left._wrapT === right._wrapT &&
      left._minificationFilter === right._minificationFilter &&
      left._magnificationFilter === right._magnificationFilter &&
      left._maximumAnisotropy === right._maximumAnisotropy)
  );
};

Sampler.DEFAULT = Object.freeze(new Sampler());

Sampler.NEAREST = Object.freeze(
  new Sampler({
    wrapR: TextureWrap.CLAMP_TO_EDGE,
    wrapS: TextureWrap.CLAMP_TO_EDGE,
    wrapT: TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: TextureMinificationFilter.NEAREST,
    magnificationFilter: TextureMagnificationFilter.NEAREST,
  }),
);
export default Sampler;
