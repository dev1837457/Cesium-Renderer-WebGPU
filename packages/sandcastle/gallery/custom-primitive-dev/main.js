// @ts-nocheck

import * as Cesium from "cesium";

const viewer = await Cesium.Viewer.create("cesiumContainer");

/**
 * Simple example of writing a Primitive from scratch. This
 * primitive displays a procedurally-generated surface at a given
 * position on the globe.
 */
function CustomPrimitive(cartographicPosition) {
  this.show = true;

  // This is initialized in the first call of update()
  // so we don't need a context
  this.drawCommand = undefined;

  // number of faces wide. There are resolution + 1 vertices.
  this.faceResolution = 200;

  // Compute a model matrix that puts the surface at a specific point on
  // the globe.
  this.cartographicPosition = cartographicPosition;
  const cartesianPosition = Cesium.Cartographic.toCartesian(
    cartographicPosition,
    Cesium.Ellipsoid.WGS84,
    new Cesium.Cartesian3(),
  );
  this.modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(
    cartesianPosition,
    Cesium.Ellipsoid.WGS84,
    new Cesium.Matrix4(),
  );

  this.halfWidthMeters = 10000;
  this.boundingSphere = new Cesium.BoundingSphere(
    cartesianPosition,
    this.halfWidthMeters * Math.SQRT2,
  );

  this.time = undefined;
}

/**
 * generate a quad that's subdivided into faceResolution x faceResolution quads.
 * The vertices will be adjusted in the vertex shader.
 */
function generateVertices(faceResolution, halfWidthMeters) {
  const vertexResolution = faceResolution + 1;
  const vertexCount = vertexResolution * vertexResolution;
  const componentsPerVertex = 3;
  const vertices = new Float32Array(vertexCount * componentsPerVertex);
  for (let i = 0; i < vertexResolution; i++) {
    for (let j = 0; j < vertexResolution; j++) {
      const u = i / (vertexResolution - 1);
      const v = j / (vertexResolution - 1);
      const index = i * vertexResolution + j;
      const x = halfWidthMeters * (2 * u - 1);
      const y = halfWidthMeters * (2 * v - 1);
      const z = 0;

      vertices[index * componentsPerVertex] = x;
      vertices[index * componentsPerVertex + 1] = y;
      vertices[index * componentsPerVertex + 2] = z;
    }
  }
  return vertices;
}

/**
 * Tessellate a big square region into faceResolution x faceResolution quads
 */
function generateIndices(faceResolution) {
  const indicesPerQuad = 6;
  const indexCount = faceResolution * faceResolution * indicesPerQuad;
  const indices = new Uint16Array(indexCount);

  const vertexResolution = faceResolution + 1;

  let quadIndex = 0;
  for (let i = 0; i < faceResolution; i++) {
    for (let j = 0; j < faceResolution; j++) {
      const a = i * vertexResolution + j;
      const b = i * vertexResolution + (j + 1);
      const c = (i + 1) * vertexResolution + (j + 1);
      const d = (i + 1) * vertexResolution + j;

      indices[quadIndex * indicesPerQuad] = a;
      indices[quadIndex * indicesPerQuad + 1] = b;
      indices[quadIndex * indicesPerQuad + 2] = c;
      indices[quadIndex * indicesPerQuad + 3] = c;
      indices[quadIndex * indicesPerQuad + 4] = d;
      indices[quadIndex * indicesPerQuad + 5] = a;
      quadIndex++;
    }
  }

  return indices;
}

const scratchColor = new Cesium.Color();
/**
 * Generate a 1D texture for the color palette
 */
function generateTexture(context) {
  const width = 256;
  const textureTypedArray = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const bucket32 = 32 * Math.floor(i / 32);
    const bucket4 = 4 * Math.floor(i / 4);
    const color = Cesium.Color.fromHsl(
      bucket32 / width,
      bucket32 / width,
      (255 - bucket4) / width,
      1.0,
      scratchColor,
    );
    textureTypedArray[4 * i] = 255 * color.red;
    textureTypedArray[4 * i + 1] = 255 * color.green;
    textureTypedArray[4 * i + 2] = 255 * color.blue;
    textureTypedArray[4 * i + 3] = 255 * color.alpha;
  }

  return new Cesium.Texture({
    context: context,
    pixelFormat: Cesium.PixelFormat.RGBA,
    pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
    source: {
      width: width,
      height: 1,
      arrayBufferView: textureTypedArray,
    },
    flipY: false,
    sampler: new Cesium.Sampler({
      minificationFilter: Cesium.TextureMinificationFilter.NEAREST,
      magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST,
    }),
  });
}

function initialize(primitive, context) {
  // Two plane waves make an interference pattern. Color follows the wave height.
  const shader = `
    struct SurfaceUniforms {
      modelViewProjection: mat4x4f,
      timeAndDepth: vec4f,
    }

    struct VertexOutput {
      @builtin(position) position: vec4f,
      @location(0) surfacePosition: vec2f,
      @location(1) depthFromNear: f32,
    }

    struct FragmentOutput {
      @location(0) color: vec4f,
      @builtin(frag_depth) depth: f32,
    }

    @group(0) @binding(0) var palette: texture_2d<f32>;
    @group(0) @binding(1) var paletteSampler: sampler;
    @group(0) @binding(2) var<uniform> frame: SurfaceUniforms;

    fn wave(position: vec2f) -> f32 {
      let k1 = vec2f(0.0004, 0.0001);
      let k2 = vec2f(0.0001, 0.0004);
      let phase = frame.timeAndDepth.x * 0.002;
      let tau = 6.283185307179586;
      return sin(tau * dot(position, k1) - phase) +
             sin(tau * dot(position, k2) - phase);
    }

    @vertex fn vertex(@location(0) position: vec3f) -> VertexOutput {
      var clip = frame.modelViewProjection * vec4f(position.xy, 1000.0 * wave(position.xy), 1.0);
      let depthFromNear = clip.w - frame.timeAndDepth.y + 1.0;
      clip.z = (clip.z + clip.w) * 0.5;
      return VertexOutput(clip, position.xy, depthFromNear);
    }

    @fragment fn fragment(input: VertexOutput) -> FragmentOutput {
      let index = 0.5 + 0.25 * wave(input.surfacePosition);
      let color = textureSampleLevel(palette, paletteSampler, vec2f(index, 0.5), 0.0);
      var depth = input.position.z;
      if frame.timeAndDepth.w != 0.0 {
        depth = log2(max(1.0, input.depthFromNear)) * frame.timeAndDepth.z;
      }
      return FragmentOutput(color, depth);
    }
  `;

  const positionLocation = 0;
  const renderState = Cesium.RenderState.fromCache({
    depthTest: {
      enabled: true,
    },
  });

  const frameUniforms = new Float32Array(20);
  const shaderProgram = Cesium.ShaderProgram.fromCache({
    context: context,
    vertexShaderSource: shader,
    fragmentShaderSource: shader,
    vertexShaderEntryPoint: "vertex",
    fragmentShaderEntryPoint: "fragment",
    bindingKey: "custom-primitive-wave",
    textureBindings: [{ texture: "u_texture", sampler: true }],
    uniformBinding(uniforms, context) {
      const state = context.uniformState;
      Cesium.Matrix4.pack(state.modelViewProjection, frameUniforms);
      frameUniforms.set(
        [
          uniforms.u_time(),
          state.currentFrustum.x,
          state.oneOverLog2FarDepthFromNearPlusOne,
          Number(state.frameState.useLogDepth),
        ],
        16,
      );
      return frameUniforms;
    },
  });

  const positionTypedArray = generateVertices(
    primitive.faceResolution,
    primitive.halfWidthMeters,
  );
  const positionVertexBuffer = Cesium.Buffer.createVertexBuffer({
    context: context,
    typedArray: positionTypedArray,
    usage: Cesium.BufferUsage.STATIC_DRAW,
  });

  const positionAttribute = {
    index: positionLocation,
    vertexBuffer: positionVertexBuffer,
    componentsPerAttribute: 3,
    componentDatatype:
      Cesium.ComponentDatatype.fromTypedArray(positionTypedArray),
  };

  const indexCount = primitive.faceResolution * primitive.faceResolution * 6;
  const indexTypedArray = generateIndices(primitive.faceResolution);
  const indexBuffer = Cesium.Buffer.createIndexBuffer({
    context: context,
    typedArray: indexTypedArray,
    indexDatatype: Cesium.IndexDatatype.UNSIGNED_SHORT,
    usage: Cesium.BufferUsage.STATIC_DRAW,
  });

  const vertexArray = new Cesium.VertexArray({
    context: context,
    attributes: [positionAttribute],
    indexBuffer: indexBuffer,
  });

  const texture = generateTexture(context);

  primitive.time = performance.now();
  const uniformMap = {
    u_time: function () {
      const now = performance.now();
      return now - primitive.time;
    },
    u_texture: function () {
      return texture;
    },
  };

  const drawCommand = new Cesium.DrawCommand({
    boundingVolume: primitive.boundingSphere,
    modelMatrix: primitive.modelMatrix,
    pass: Cesium.Pass.OPAQUE,
    shaderProgram: shaderProgram,
    renderState: renderState,
    vertexArray: vertexArray,
    count: indexCount,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    uniformMap: uniformMap,
  });
  primitive.drawCommand = drawCommand;
}

CustomPrimitive.prototype.update = function (frameState) {
  if (!this.show) {
    return;
  }

  // Rendering resources are initialized in the first update() call
  // so we have access to the rendering context
  if (!Cesium.defined(this.drawCommand)) {
    initialize(this, frameState.context);
  }

  frameState.commandList.push(this.drawCommand);
};

CustomPrimitive.prototype.isDestroyed = function () {
  return false;
};

CustomPrimitive.prototype.destroy = function () {
  const command = this.drawCommand;
  if (command !== undefined) {
    command.vertexArray.destroy();
    command.shaderProgram.destroy();
    command.uniformMap.u_texture().destroy();
  }
  return Cesium.destroyObject(this);
};

const position = new Cesium.Cartographic(0, 0, 1000.0);
viewer.scene.primitives.add(new CustomPrimitive(position));
viewer.camera.flyTo({
  destination: Cesium.Cartesian3.fromDegrees(0, 0, 50000),
  duration: 0.1,
});
