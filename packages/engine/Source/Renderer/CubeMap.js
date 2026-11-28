import {
  BoxGeometry,
  Cartesian3,
  DeveloperError,
  GeometryPipeline,
  PixelFormat,
  VertexFormat,
} from "@cesium/core";
import BufferUsage from "./BufferUsage.js";
import CubeMapFace from "./CubeMapFace.js";
import Texture from "./Texture.js";
import VertexArray from "./VertexArray.js";

/** @private */
class CubeMap extends Texture {
  constructor(options = {}) {
    const { source } = options;
    const first = source?.positiveX;
    const width = options.width ?? first?.naturalWidth ?? first?.width;
    const height = options.height ?? first?.naturalHeight ?? first?.height;
    if (PixelFormat.isDepthFormat(options.pixelFormat)) {
      throw new DeveloperError("Cube map faces require a color format.");
    }
    if (width !== height) {
      throw new DeveloperError("Cube map faces must be square.");
    }
    super({
      ...options,
      source: undefined,
      width,
      height,
      layers: 6,
      viewDimension: "cube",
    });

    try {
      for (const [layer, face] of Array.from(CubeMap.faceNames()).entries()) {
        const view = new CubeMapFace(this, layer);
        this[face] = view;
        if (source !== undefined) {
          const image = source[face];
          const faceWidth = image?.naturalWidth ?? image?.width;
          const faceHeight = image?.naturalHeight ?? image?.height;
          if (faceWidth !== width || faceHeight !== height) {
            throw new DeveloperError(
              "All cube map source faces must have the selected dimensions.",
            );
          }
          view.copyFrom({ source: image });
        }
      }
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  copyFace(frameState, texture, face, mipLevel = 0) {
    frameState.context.copyTexture(
      { texture: texture.gpuTexture },
      { texture: this.gpuTexture, mipLevel, origin: [0, 0, this[face].layer] },
      [texture.width, texture.height],
    );
  }

  loadMipmaps(source) {
    if (source.length !== this._generatedMipLevelCount - 1) {
      throw new DeveloperError("Cube map uploads must provide all mip levels.");
    }
    this._expandMipLevels(source.length + 1);
    for (const [index, mip] of source.entries()) {
      for (const face of CubeMap.faceNames()) {
        this[face].copyFrom({ source: mip[face], mipLevel: index + 1 });
      }
    }
  }
}

CubeMap.FaceName = Object.freeze({
  POSITIVEX: "positiveX",
  NEGATIVEX: "negativeX",
  POSITIVEY: "positiveY",
  NEGATIVEY: "negativeY",
  POSITIVEZ: "positiveZ",
  NEGATIVEZ: "negativeZ",
});

function* makeFaceNamesIterator() {
  yield CubeMap.FaceName.POSITIVEX;
  yield CubeMap.FaceName.NEGATIVEX;
  yield CubeMap.FaceName.POSITIVEY;
  yield CubeMap.FaceName.NEGATIVEY;
  yield CubeMap.FaceName.POSITIVEZ;
  yield CubeMap.FaceName.NEGATIVEZ;
}

/**
 * Creates an iterator for looping over the cubemap faces.
 * @type {Iterable<CubeMap.FaceName>}
 * @private
 */
CubeMap.faceNames = function () {
  return makeFaceNamesIterator();
};

CubeMap.getDirection = function (face, result) {
  switch (face) {
    case CubeMap.FaceName.POSITIVEX:
      return Cartesian3.clone(Cartesian3.UNIT_X, result);
    case CubeMap.FaceName.NEGATIVEX:
      return Cartesian3.negate(Cartesian3.UNIT_X, result);
    case CubeMap.FaceName.POSITIVEY:
      return Cartesian3.clone(Cartesian3.UNIT_Y, result);
    case CubeMap.FaceName.NEGATIVEY:
      return Cartesian3.negate(Cartesian3.UNIT_Y, result);
    case CubeMap.FaceName.POSITIVEZ:
      return Cartesian3.clone(Cartesian3.UNIT_Z, result);
    case CubeMap.FaceName.NEGATIVEZ:
      return Cartesian3.negate(Cartesian3.UNIT_Z, result);
  }
};

CubeMap.createVertexArray = function (context) {
  const geometry = BoxGeometry.createGeometry(
    BoxGeometry.fromDimensions({
      dimensions: new Cartesian3(2.0, 2.0, 2.0),
      vertexFormat: VertexFormat.POSITION_ONLY,
    }),
  );
  const attributeLocations =
    GeometryPipeline.createAttributeLocations(geometry);

  return VertexArray.fromGeometry({
    context: context,
    geometry: geometry,
    attributeLocations: attributeLocations,
    bufferUsage: BufferUsage.STATIC_DRAW,
  });
};

export default CubeMap;
