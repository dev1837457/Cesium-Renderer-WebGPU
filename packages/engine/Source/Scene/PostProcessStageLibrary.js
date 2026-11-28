import {
  Cartesian3,
  Cartesian4,
  Color,
  Ellipsoid,
  Matrix4,
  createGuid,
  defined,
} from "@cesium/core";
import buildModuleUrl from "../Core/buildModuleUrl.js";
import AmbientOcclusionGenerate from "../Shaders/WebGPU/AmbientOcclusionGenerate.js";
import AmbientOcclusionModulate from "../Shaders/WebGPU/AmbientOcclusionModulate.js";
import BlackAndWhite from "../Shaders/WebGPU/BlackAndWhite.js";
import BloomComposite from "../Shaders/WebGPU/BloomComposite.js";
import Brightness from "../Shaders/WebGPU/Brightness.js";
import ContrastBias from "../Shaders/WebGPU/ContrastBias.js";
import DepthOfField from "../Shaders/WebGPU/DepthOfField.js";
import DepthView from "../Shaders/WebGPU/DepthView.js";
import EdgeDetection from "../Shaders/WebGPU/EdgeDetection.js";
import PostProcessDepth from "../Shaders/WebGPU/PostProcessDepth.js";
import ToneMapping from "../Shaders/WebGPU/ToneMapping.js";
import FXAA from "../Shaders/WebGPU/FXAA.js";
import GaussianBlur1D from "../Shaders/WebGPU/GaussianBlur1D.js";
import LensFlare from "../Shaders/WebGPU/LensFlare.js";
import NightVision from "../Shaders/WebGPU/NightVision.js";
import Silhouette from "../Shaders/WebGPU/Silhouette.js";
import PostProcessSelection from "../Shaders/WebGPU/PostProcessSelection.js";
import AutoExposure from "./AutoExposure.js";
import PostProcessStage from "./PostProcessStage.js";
import PostProcessStageComposite from "./PostProcessStageComposite.js";
import PostProcessStageSampleMode from "./PostProcessStageSampleMode.js";

/**
 * Contains functions for creating common post-process stages.
 *
 * @namespace PostProcessStageLibrary
 */
const PostProcessStageLibrary = {};

const colorBinding = [{ texture: "colorTexture", sampler: true }];
const lensEyeScratch = new Cartesian4();
const lensClipScratch = new Cartesian4();

function packLensFlareUniforms(uniforms, context) {
  const state = context.uniformState;
  const frameState = state.frameState;
  const sun =
    frameState.morphTime === 1.0
      ? Cartesian4.fromElements(
          state.sunPositionWC.x,
          state.sunPositionWC.y,
          state.sunPositionWC.z,
          1.0,
          lensEyeScratch,
        )
      : Cartesian4.fromElements(
          state.sunPositionColumbusView.z,
          state.sunPositionColumbusView.x,
          state.sunPositionColumbusView.y,
          1.0,
          lensEyeScratch,
        );
  Matrix4.multiplyByVector(state.viewProjection, sun, lensClipScratch);
  const sunX = lensClipScratch.x / lensClipScratch.w;
  const sunY = lensClipScratch.y / lensClipScratch.w;
  const active =
    Cartesian3.magnitude(frameState.camera.positionWC) > 6500000.0 &&
    lensClipScratch.w > 0 &&
    Math.abs(sunX) <= 1.1 &&
    Math.abs(sunY) <= 1.1;
  const globeEye = Matrix4.getColumn(state.view, 3, lensEyeScratch);
  const globeClip = Matrix4.multiplyByVector(
    state.projection,
    globeEye,
    lensClipScratch,
  );
  const globeX = globeClip.x / globeClip.w;
  const globeY = globeClip.y / globeClip.w;
  const globeRadius = Math.abs(
    (uniforms.earthRadius() * 1.5 * state.projection[0]) / globeClip.w,
  );
  const viewport = state.viewport;
  return new Float32Array([
    sunX,
    sunY,
    state.view[2] + state.view[5],
    Number(active),
    globeX,
    globeY,
    globeRadius,
    0.0,
    viewport.width,
    viewport.height,
    state.pixelRatio,
    0.0,
    uniforms.distortion(),
    uniforms.ghostDispersal(),
    uniforms.haloWidth(),
    uniforms.intensity(),
    uniforms.dirtAmount(),
    0.0,
    0.0,
    0.0,
  ]);
}

function packDepthUniforms(context, values) {
  const state = context.uniformState;
  Matrix4.pack(state.inverseProjection, values, 0);
  values[16] = state.currentFrustum.x;
  values[17] = state.currentFrustum.y;
  values[18] = state.log2FarDepthFromNearPlusOne;
  values[19] = state.frameState.useLogDepth ? 1 : 0;
  return values;
}

function packBlurUniforms(uniforms, context) {
  const texture = uniforms.colorTexture();
  const step = uniforms.stepSize() * context.uniformState.pixelRatio;
  return new Float32Array([
    uniforms.delta(),
    uniforms.sigma(),
    uniforms.direction(),
    0,
    step / texture.width,
    step / texture.height,
    0,
    0,
  ]);
}

function createBlur(name) {
  const delta = 1.0;
  const sigma = 2.0;
  const stepSize = 1.0;

  const blurX = new PostProcessStage({
    name: `${name}_x_direction`,
    fragmentShader: GaussianBlur1D,
    textureBindings: colorBinding,
    bindingKey: "postProcessGaussianBlur",
    uniformBinding: packBlurUniforms,
    uniforms: {
      delta: delta,
      sigma: sigma,
      stepSize: stepSize,
      direction: 0.0,
    },
    sampleMode: PostProcessStageSampleMode.LINEAR,
  });
  const blurY = new PostProcessStage({
    name: `${name}_y_direction`,
    fragmentShader: GaussianBlur1D,
    textureBindings: colorBinding,
    bindingKey: "postProcessGaussianBlur",
    uniformBinding: packBlurUniforms,
    uniforms: {
      delta: delta,
      sigma: sigma,
      stepSize: stepSize,
      direction: 1.0,
    },
    sampleMode: PostProcessStageSampleMode.LINEAR,
  });

  const uniforms = {};
  Object.defineProperties(uniforms, {
    delta: {
      get: function () {
        return blurX.uniforms.delta;
      },
      set: function (value) {
        const blurXUniforms = blurX.uniforms;
        const blurYUniforms = blurY.uniforms;
        blurXUniforms.delta = blurYUniforms.delta = value;
      },
    },
    sigma: {
      get: function () {
        return blurX.uniforms.sigma;
      },
      set: function (value) {
        const blurXUniforms = blurX.uniforms;
        const blurYUniforms = blurY.uniforms;
        blurXUniforms.sigma = blurYUniforms.sigma = value;
      },
    },
    stepSize: {
      get: function () {
        return blurX.uniforms.stepSize;
      },
      set: function (value) {
        const blurXUniforms = blurX.uniforms;
        const blurYUniforms = blurY.uniforms;
        blurXUniforms.stepSize = blurYUniforms.stepSize = value;
      },
    },
  });
  return new PostProcessStageComposite({
    name: name,
    stages: [blurX, blurY],
    uniforms: uniforms,
  });
}

/**
 * Creates a post-process stage that applies a Gaussian blur to the input texture. This stage is usually applied in conjunction with another stage.
 * <p>
 * This stage has the following uniforms: <code>delta</code>, <code>sigma</code>, and <code>stepSize</code>.
 * </p>
 * <p>
 * <code>delta</code> and <code>sigma</code> are used to compute the weights of a Gaussian filter. The equation is <code>exp((-0.5 * delta * delta) / (sigma * sigma))</code>.
 * The default value for <code>delta</code> is <code>1.0</code>. The default value for <code>sigma</code> is <code>2.0</code>.
 * <code>stepSize</code> is the distance to the next texel. The default is <code>1.0</code>.
 * </p>
 * @return {PostProcessStageComposite} A post-process stage that applies a Gaussian blur to the input texture.
 */
PostProcessStageLibrary.createBlurStage = function () {
  return createBlur("czm_blur");
};

/**
 * Creates a post-process stage that applies a depth of field effect.
 * <p>
 * Depth of field simulates camera focus. Objects in the scene that are in focus
 * will be clear whereas objects not in focus will be blurred.
 * </p>
 * <p>
 * This stage has the following uniforms: <code>focalDistance</code>, <code>delta</code>, <code>sigma</code>, and <code>stepSize</code>.
 * </p>
 * <p>
 * <code>focalDistance</code> is the distance in meters from the camera to set the camera focus.
 * </p>
 * <p>
 * <code>delta</code>, <code>sigma</code>, and <code>stepSize</code> are the same properties as {@link PostProcessStageLibrary#createBlurStage}.
 * The blur is applied to the areas out of focus.
 * </p>
 * @return {PostProcessStageComposite} A post-process stage that applies a depth of field effect.
 */
PostProcessStageLibrary.createDepthOfFieldStage = function () {
  const blur = createBlur("czm_depth_of_field_blur");
  const dof = new PostProcessStage({
    name: "czm_depth_of_field_composite",
    fragmentShader: `${PostProcessDepth}\n${DepthOfField}`,
    textureBindings: [
      ...colorBinding,
      { texture: "blurTexture", sampler: true },
      "depthTexture",
    ],
    bindingKey: "depthOfField",
    uniformBinding: (uniforms, context) => {
      const values = packDepthUniforms(context, new Float32Array(24));
      values[20] = uniforms.focalDistance();
      return values;
    },
    uniforms: {
      focalDistance: 5.0,
      blurTexture: blur.name,
    },
  });

  const uniforms = {};
  Object.defineProperties(uniforms, {
    focalDistance: {
      get: function () {
        return dof.uniforms.focalDistance;
      },
      set: function (value) {
        dof.uniforms.focalDistance = value;
      },
    },
    delta: {
      get: function () {
        return blur.uniforms.delta;
      },
      set: function (value) {
        blur.uniforms.delta = value;
      },
    },
    sigma: {
      get: function () {
        return blur.uniforms.sigma;
      },
      set: function (value) {
        blur.uniforms.sigma = value;
      },
    },
    stepSize: {
      get: function () {
        return blur.uniforms.stepSize;
      },
      set: function (value) {
        blur.uniforms.stepSize = value;
      },
    },
  });
  return new PostProcessStageComposite({
    name: "czm_depth_of_field",
    stages: [blur, dof],
    inputPreviousStageTexture: false,
    uniforms: uniforms,
  });
};

/**
 * Whether or not a depth of field stage is supported.
 * <p>
 * This stage requires the WEBGL_depth_texture extension.
 * </p>
 *
 * @param {Scene} scene The scene.
 * @return {boolean} Whether this post process stage is supported.
 *
 * @see {Context#depthTexture}
 * @see {@link http://www.khronos.org/registry/webgl/extensions/WEBGL_depth_texture/|WEBGL_depth_texture}
 */
PostProcessStageLibrary.isDepthOfFieldSupported = function (scene) {
  return scene.context.depthTexture;
};

/**
 * Creates a post-process stage that detects edges.
 * <p>
 * Writes the color to the output texture with alpha set to 1.0 when it is on an edge.
 * </p>
 * <p>
 * This stage has the following uniforms: <code>color</code> and <code>length</code>
 * </p>
 * <ul>
 * <li><code>color</code> is the color of the highlighted edge. The default is {@link Color#BLACK}.</li>
 * <li><code>length</code> is the length of the edges in pixels. The default is <code>0.5</code>.</li>
 * </ul>
 * <p>
 * This stage is not supported in 2D.
 * </p>
 * @return {PostProcessStage} A post-process stage that applies an edge detection effect.
 *
 * @example
 * // multiple silhouette effects
 * const yellowEdge = Cesium.PostProcessStageLibrary.createEdgeDetectionStage();
 * yellowEdge.uniforms.color = Cesium.Color.YELLOW;
 * yellowEdge.selected = [feature0];
 *
 * const greenEdge = Cesium.PostProcessStageLibrary.createEdgeDetectionStage();
 * greenEdge.uniforms.color = Cesium.Color.LIME;
 * greenEdge.selected = [feature1];
 *
 * // draw edges around feature0 and feature1
 * postProcessStages.add(Cesium.PostProcessStageLibrary.createSilhouetteStage([yellowEdge, greenEdge]);
 */
PostProcessStageLibrary.createEdgeDetectionStage = function () {
  const name = createGuid();
  const fragmentShader = EdgeDetection.replace("SELECTION_BINDINGS", "")
    .replace("PARAMETER_BINDING", "1")
    .replace("SELECTION_INITIALIZE", "")
    .replace("SELECTION_SAMPLE", "")
    .replace("SELECTION_RESULT", "");
  const selectedFragmentShader = EdgeDetection.replace(
    "SELECTION_BINDINGS",
    `
      @group(0) @binding(1) var idTexture: texture_2d<f32>;
      @group(0) @binding(2) var selectedIds: texture_2d<f32>;
      ${PostProcessSelection}
    `,
  )
    .replace("PARAMETER_BINDING", "3")
    .replace("SELECTION_INITIALIZE", "var selected = false;")
    .replace(
      "SELECTION_SAMPLE",
      `
      selected = selected || matchesSelectedId(west) || matchesSelectedId(east) ||
        matchesSelectedId(north) || matchesSelectedId(south);
    `,
    )
    .replace("SELECTION_RESULT", "&& selected");
  return new PostProcessStage({
    name: `czm_edge_detection_${name}`,
    fragmentShader,
    selectedFragmentShader,
    textureBindings: ["depthTexture"],
    uniformBinding(uniforms, context) {
      const values = new Float32Array(8);
      Color.pack(uniforms.color(), values);
      values[4] = uniforms.length();
      values[5] = context.uniformState.pixelRatio;
      return values;
    },
    bindingKey: "edgeDetection",
    uniforms: {
      length: 0.25,
      color: Color.clone(Color.BLACK),
    },
  });
};

/**
 * Whether or not an edge detection stage is supported.
 * <p>
 * This stage requires the WEBGL_depth_texture extension.
 * </p>
 *
 * @param {Scene} scene The scene.
 * @return {boolean} Whether this post process stage is supported.
 *
 * @see {Context#depthTexture}
 * @see {@link http://www.khronos.org/registry/webgl/extensions/WEBGL_depth_texture/|WEBGL_depth_texture}
 */
PostProcessStageLibrary.isEdgeDetectionSupported = function (scene) {
  return scene.context.depthTexture;
};

function getSilhouetteEdgeDetection(edgeDetectionStages) {
  if (!defined(edgeDetectionStages)) {
    return PostProcessStageLibrary.createEdgeDetectionStage();
  }

  const edgeDetection = new PostProcessStageComposite({
    name: "czm_edge_detection_multiple",
    stages: edgeDetectionStages,
    inputPreviousStageTexture: false,
  });

  const compositeUniforms = {};
  const textureBindings = [];
  const declarations = [];
  const samples = [];
  for (const [index, edge] of edgeDetectionStages.entries()) {
    const name = `edgeTexture${index}`;
    compositeUniforms[name] = edge.name;
    textureBindings.push(name);
    declarations.push(
      `@group(0) @binding(${index}) var ${name}: texture_2d<f32>;`,
    );
    samples.push(`
      let edge${index} = textureLoad(${name}, vec2i(position.xy), 0);
      if (edge${index}.a > 0.0) {
        return edge${index};
      }
    `);
  }
  const edgeComposite = new PostProcessStage({
    name: "czm_edge_detection_combine",
    fragmentShader: `
      ${declarations.join("\n")}
      @fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
        ${samples.join("\n")}
        return vec4f(0.0);
      }
    `,
    textureBindings,
    bindingKey: "combineEdges",
    uniforms: compositeUniforms,
  });
  return new PostProcessStageComposite({
    name: "czm_edge_detection_composite",
    stages: [edgeDetection, edgeComposite],
  });
}

/**
 * Creates a post-process stage that applies a silhouette effect.
 * <p>
 * A silhouette effect composites the color from the edge detection pass with input color texture.
 * </p>
 * <p>
 * This stage has the following uniforms when <code>edgeDetectionStages</code> is <code>undefined</code>: <code>color</code> and <code>length</code>
 * </p>
 * <p>
 * <code>color</code> is the color of the highlighted edge. The default is {@link Color#BLACK}.
 * <code>length</code> is the length of the edges in pixels. The default is <code>0.5</code>.
 * </p>
 * @param {PostProcessStage[]} [edgeDetectionStages] An array of edge detection post process stages.
 * @return {PostProcessStageComposite} A post-process stage that applies a silhouette effect.
 */
PostProcessStageLibrary.createSilhouetteStage = function (edgeDetectionStages) {
  const edgeDetection = getSilhouetteEdgeDetection(edgeDetectionStages);
  const silhouetteProcess = new PostProcessStage({
    name: "czm_silhouette_color_edges",
    fragmentShader: Silhouette,
    textureBindings: [
      ...colorBinding,
      { texture: "silhouetteTexture", sampler: true },
    ],
    bindingKey: "silhouette",
    uniforms: {
      silhouetteTexture: edgeDetection.name,
    },
  });

  return new PostProcessStageComposite({
    name: "czm_silhouette",
    stages: [edgeDetection, silhouetteProcess],
    inputPreviousStageTexture: false,
    uniforms: edgeDetection.uniforms,
  });
};

/**
 * Whether or not a silhouette stage is supported.
 * <p>
 * This stage requires the WEBGL_depth_texture extension.
 * </p>
 *
 * @param {Scene} scene The scene.
 * @return {boolean} Whether this post process stage is supported.
 *
 * @see {Context#depthTexture}
 * @see {@link http://www.khronos.org/registry/webgl/extensions/WEBGL_depth_texture/|WEBGL_depth_texture}
 */
PostProcessStageLibrary.isSilhouetteSupported = function (scene) {
  return scene.context.depthTexture;
};

/**
 * Creates a post-process stage that applies a bloom effect to the input texture.
 * <p>
 * A bloom effect adds glow effect, makes bright areas brighter, and dark areas darker.
 * </p>
 * <p>
 * This post-process stage has the following uniforms: <code>contrast</code>, <code>brightness</code>, <code>glowOnly</code>,
 * <code>delta</code>, <code>sigma</code>, and <code>stepSize</code>.
 * </p>
 * <ul>
 * <li><code>contrast</code> is a scalar value in the range [-255.0, 255.0] and affects the contract of the effect. The default value is <code>128.0</code>.</li>
 * <li><code>brightness</code> is a scalar value. The input texture RGB value is converted to hue, saturation, and brightness (HSB) then this value is
 * added to the brightness. The default value is <code>-0.3</code>.</li>
 * <li><code>glowOnly</code> is a boolean value. When <code>true</code>, only the glow effect will be shown. When <code>false</code>, the glow will be added to the input texture.
 * The default value is <code>false</code>. This is a debug option for viewing the effects when changing the other uniform values.</li>
 * </ul>
 * <p>
 * <code>delta</code>, <code>sigma</code>, and <code>stepSize</code> are the same properties as {@link PostProcessStageLibrary#createBlurStage}.
 * </p>
 * @return {PostProcessStageComposite} A post-process stage to applies a bloom effect.
 *
 * @private
 */
PostProcessStageLibrary.createBloomStage = function () {
  const contrastBias = new PostProcessStage({
    name: "czm_bloom_contrast_bias",
    fragmentShader: ContrastBias,
    textureBindings: colorBinding,
    bindingKey: "bloomContrastBias",
    uniformBinding: (uniforms) =>
      new Float32Array([uniforms.contrast(), uniforms.brightness(), 0, 0]),
    uniforms: {
      contrast: 128.0,
      brightness: -0.3,
    },
  });
  const blur = createBlur("czm_bloom_blur");
  const generateComposite = new PostProcessStageComposite({
    name: "czm_bloom_contrast_bias_blur",
    stages: [contrastBias, blur],
  });

  const bloomComposite = new PostProcessStage({
    name: "czm_bloom_generate_composite",
    fragmentShader: BloomComposite,
    textureBindings: [
      ...colorBinding,
      { texture: "bloomTexture", sampler: true },
    ],
    bindingKey: "bloomComposite",
    uniformBinding: (uniforms) =>
      new Float32Array([uniforms.glowOnly() ? 1 : 0, 0, 0, 0]),
    uniforms: {
      glowOnly: false,
      bloomTexture: generateComposite.name,
    },
  });

  const uniforms = {};
  Object.defineProperties(uniforms, {
    glowOnly: {
      get: function () {
        return bloomComposite.uniforms.glowOnly;
      },
      set: function (value) {
        bloomComposite.uniforms.glowOnly = value;
      },
    },
    contrast: {
      get: function () {
        return contrastBias.uniforms.contrast;
      },
      set: function (value) {
        contrastBias.uniforms.contrast = value;
      },
    },
    brightness: {
      get: function () {
        return contrastBias.uniforms.brightness;
      },
      set: function (value) {
        contrastBias.uniforms.brightness = value;
      },
    },
    delta: {
      get: function () {
        return blur.uniforms.delta;
      },
      set: function (value) {
        blur.uniforms.delta = value;
      },
    },
    sigma: {
      get: function () {
        return blur.uniforms.sigma;
      },
      set: function (value) {
        blur.uniforms.sigma = value;
      },
    },
    stepSize: {
      get: function () {
        return blur.uniforms.stepSize;
      },
      set: function (value) {
        blur.uniforms.stepSize = value;
      },
    },
  });

  return new PostProcessStageComposite({
    name: "czm_bloom",
    stages: [generateComposite, bloomComposite],
    inputPreviousStageTexture: false,
    uniforms: uniforms,
  });
};

/**
 * Creates a post-process stage that Horizon-based Ambient Occlusion (HBAO) to the input texture.
 * <p>
 * Ambient occlusion simulates shadows from ambient light. These shadows would always be present when the
 * surface receives light and regardless of the light's position.
 * </p>
 * <p>
 * The uniforms have the following properties:
 * <ul>
 * <li><code>intensity</code> is a scalar value used to lighten or darken the shadows exponentially. Higher values make the shadows darker. The default value is <code>3.0</code>.</li>
 * <li><code>bias</code> is a scalar value representing an angle in radians. If the dot product between the normal of the sample and the vector to the camera is less than this value,
 * sampling stops in the current direction. This is used to remove shadows from near planar edges. The default value is <code>0.1</code>.</li>
 * <li><code>lengthCap</code> is a scalar value representing a length in meters. If the distance from the current sample to first sample is greater than this value,
 * sampling stops in the current direction. The default value is <code>0.26</code>.</li>
 * <li><code>directionCount</code> is the number of directions along which the ray marching will search for occluders. The default value is <code>8</code>.</li>
 * <li><code>stepCount</code> is the number of steps the ray marching will take along each direction. The default value is <code>32</code>.</li>
 * <li><code>randomTexture</code> is a texture where the red channel is a random value in [0.0, 1.0]. The default value is <code>undefined</code>. This texture needs to be set.</li>
 * <li><code>ambientOcclusionOnly</code> is a boolean value. When <code>true</code>, only the shadows generated are written to the output. When <code>false</code>, the input texture is modulated
 * with the ambient occlusion. This is a useful debug option for seeing the effects of changing the uniform values. The default value is <code>false</code>.</li>
 * </ul>
 * @return {PostProcessStageComposite} A post-process stage that applies an ambient occlusion effect.
 *
 * @private
 */
PostProcessStageLibrary.createAmbientOcclusionStage = function () {
  const generate = new PostProcessStage({
    name: "czm_ambient_occlusion_generate",
    fragmentShader: `${PostProcessDepth}\n${AmbientOcclusionGenerate}`,
    textureBindings: ["depthTexture", "randomTexture"],
    bindingKey: "ambientOcclusionGenerate",
    uniformBinding: (uniforms, context) => {
      const values = packDepthUniforms(context, new Float32Array(28));
      values[20] = uniforms.intensity();
      values[21] = uniforms.bias();
      values[22] = uniforms.lengthCap();
      values[23] = uniforms.directionCount();
      values[24] = uniforms.stepCount();
      return values;
    },
    uniforms: {
      intensity: 3.0,
      bias: 0.1,
      lengthCap: 0.26,
      directionCount: 8,
      stepCount: 32,
      randomTexture: undefined,
    },
  });

  const ambientOcclusionModulate = new PostProcessStage({
    name: "czm_ambient_occlusion_composite",
    fragmentShader: AmbientOcclusionModulate,
    textureBindings: [
      ...colorBinding,
      { texture: "ambientOcclusionTexture", sampler: true },
    ],
    bindingKey: "ambientOcclusionModulate",
    uniformBinding: (uniforms) =>
      new Float32Array([uniforms.ambientOcclusionOnly() ? 1 : 0, 0, 0, 0]),
    uniforms: {
      ambientOcclusionOnly: false,
      ambientOcclusionTexture: generate.name,
    },
  });

  const uniforms = {};
  Object.defineProperties(uniforms, {
    intensity: {
      get: function () {
        return generate.uniforms.intensity;
      },
      set: function (value) {
        generate.uniforms.intensity = value;
      },
    },
    bias: {
      get: function () {
        return generate.uniforms.bias;
      },
      set: function (value) {
        generate.uniforms.bias = value;
      },
    },
    lengthCap: {
      get: function () {
        return generate.uniforms.lengthCap;
      },
      set: function (value) {
        generate.uniforms.lengthCap = value;
      },
    },
    directionCount: {
      get: function () {
        return generate.uniforms.directionCount;
      },
      set: function (value) {
        generate.uniforms.directionCount = value;
      },
    },
    stepCount: {
      get: function () {
        return generate.uniforms.stepCount;
      },
      set: function (value) {
        generate.uniforms.stepCount = value;
      },
    },
    randomTexture: {
      get: function () {
        return generate.uniforms.randomTexture;
      },
      set: function (value) {
        generate.uniforms.randomTexture = value;
      },
    },
    ambientOcclusionOnly: {
      get: function () {
        return ambientOcclusionModulate.uniforms.ambientOcclusionOnly;
      },
      set: function (value) {
        ambientOcclusionModulate.uniforms.ambientOcclusionOnly = value;
      },
    },
  });

  return new PostProcessStageComposite({
    name: "czm_ambient_occlusion",
    stages: [generate, ambientOcclusionModulate],
    inputPreviousStageTexture: false,
    uniforms: uniforms,
  });
};

/**
 * Whether or not an ambient occlusion stage is supported.
 * <p>
 * This stage requires the WEBGL_depth_texture extension.
 * </p>
 *
 * @param {Scene} scene The scene.
 * @return {boolean} Whether this post process stage is supported.
 *
 * @see {Context#depthTexture}
 * @see {@link http://www.khronos.org/registry/webgl/extensions/WEBGL_depth_texture/|WEBGL_depth_texture}
 */
PostProcessStageLibrary.isAmbientOcclusionSupported = function (scene) {
  return scene.context.depthTexture;
};

/**
 * Creates a post-process stage that applies Fast Approximate Anti-aliasing (FXAA) to the input texture.
 * @return {PostProcessStage} A post-process stage that applies Fast Approximate Anti-aliasing to the input texture.
 *
 * @private
 */
PostProcessStageLibrary.createFXAAStage = function () {
  return new PostProcessStage({
    name: "czm_FXAA",
    fragmentShader: FXAA,
    textureBindings: [{ texture: "colorTexture", sampler: true }],
    sampleMode: PostProcessStageSampleMode.LINEAR,
  });
};

function createTonemappingStage(name, operation, useAutoExposure, white) {
  const source = ToneMapping.replace(
    "AUTO_EXPOSURE_BINDING",
    useAutoExposure
      ? "@group(0) @binding(2) var autoExposure: texture_2d<f32>;"
      : "",
  )
    .replace("UNIFORM_BINDING", useAutoExposure ? "3" : "2")
    .replace(
      "EXPOSURE",
      useAutoExposure
        ? "1.0 / max(textureLoad(autoExposure, vec2i(0), 0).r, 0.00001)"
        : "settings.options.x",
    );
  const uniforms = { autoExposure: undefined, exposure: 1.0 };
  if (white !== undefined) {
    uniforms.white = white;
  }
  return new PostProcessStage({
    name,
    fragmentShader: source,
    uniforms,
    textureBindings: useAutoExposure
      ? [...colorBinding, "autoExposure"]
      : colorBinding,
    bindingKey: name,
    uniformBinding: (uniforms, context) => {
      const values = new Float32Array(8);
      values[0] = uniforms.exposure();
      values[1] = context.uniformState.gamma;
      values[2] = operation;
      Color.pack(uniforms.white?.() ?? Color.WHITE, values, 4);
      return values;
    },
  });
}

/** @private */
PostProcessStageLibrary.createAcesTonemappingStage = function (
  useAutoExposure,
) {
  return createTonemappingStage("czm_aces", 0, useAutoExposure);
};

/** @private */
PostProcessStageLibrary.createFilmicTonemappingStage = function (
  useAutoExposure,
) {
  return createTonemappingStage("czm_filmic", 1, useAutoExposure);
};

/** @private */
PostProcessStageLibrary.createPbrNeutralTonemappingStage = function (
  useAutoExposure,
) {
  return createTonemappingStage("czm_pbr_neutral", 2, useAutoExposure);
};

/** @private */
PostProcessStageLibrary.createReinhardTonemappingStage = function (
  useAutoExposure,
) {
  return createTonemappingStage("czm_reinhard", 3, useAutoExposure);
};

/** @private */
PostProcessStageLibrary.createModifiedReinhardTonemappingStage = function (
  useAutoExposure,
) {
  return createTonemappingStage(
    "czm_modified_reinhard",
    4,
    useAutoExposure,
    Color.WHITE,
  );
};

/**
 * Creates a post-process stage that finds the average luminance of the input texture.
 * @return {PostProcessStage} A post-process stage that finds the average luminance of the input texture.
 * @private
 */
PostProcessStageLibrary.createAutoExposureStage = function () {
  return new AutoExposure();
};

/**
 * Creates a post-process stage that renders the input texture with black and white gradations.
 * <p>
 * This stage has one uniform value, <code>gradations</code>, which scales the luminance of each pixel.
 * </p>
 * @return {PostProcessStage} A post-process stage that renders the input texture with black and white gradations.
 */
PostProcessStageLibrary.createBlackAndWhiteStage = function () {
  const fragmentShader = BlackAndWhite.replace("SELECTION_BINDINGS", "")
    .replace("SELECTION_TEST", "")
    .replace("PARAMETER_BINDING", "2");
  const selectedFragmentShader = BlackAndWhite.replace(
    "SELECTION_BINDINGS",
    `@group(0) @binding(2) var idTexture: texture_2d<f32>;
       @group(0) @binding(3) var selectedIds: texture_2d<f32>;
       ${PostProcessSelection}`,
  )
    .replace(
      "SELECTION_TEST",
      `if matchesSelectedId(vec2i(position.xy)) {
         return vec4f(rgb, 1.0);
       }`,
    )
    .replace("PARAMETER_BINDING", "4");
  return new PostProcessStage({
    name: "czm_black_and_white",
    fragmentShader,
    selectedFragmentShader,
    textureBindings: colorBinding,
    bindingKey: "blackAndWhite",
    uniformBinding: (uniforms) =>
      new Float32Array([uniforms.gradations(), 0, 0, 0]),
    uniforms: {
      gradations: 5.0,
    },
  });
};

/**
 * Creates a post-process stage that saturates the input texture.
 * <p>
 * This stage has one uniform value, <code>brightness</code>, which scales the saturation of each pixel.
 * </p>
 * @return {PostProcessStage} A post-process stage that saturates the input texture.
 */
PostProcessStageLibrary.createBrightnessStage = function () {
  return new PostProcessStage({
    name: "czm_brightness",
    fragmentShader: Brightness,
    textureBindings: colorBinding,
    bindingKey: "brightness",
    uniformBinding: (uniforms) =>
      new Float32Array([uniforms.brightness(), 0, 0, 0]),
    uniforms: {
      brightness: 0.5,
    },
  });
};

/**
 * Creates a post-process stage that adds a night vision effect to the input texture.
 * @return {PostProcessStage} A post-process stage that adds a night vision effect to the input texture.
 */
PostProcessStageLibrary.createNightVisionStage = function () {
  return new PostProcessStage({
    name: "czm_night_vision",
    fragmentShader: NightVision,
    textureBindings: colorBinding,
    bindingKey: "nightVision",
    uniformBinding: (uniforms, context) =>
      new Float32Array([context.uniformState.frameState.frameNumber, 0, 0, 0]),
  });
};

/**
 * Creates a post-process stage that replaces the input color texture with a black and white texture representing the fragment depth at each pixel.
 * @return {PostProcessStage} A post-process stage that replaces the input color texture with a black and white texture representing the fragment depth at each pixel.
 *
 * @private
 */
PostProcessStageLibrary.createDepthViewStage = function () {
  return new PostProcessStage({
    name: "czm_depth_view",
    fragmentShader: DepthView,
    textureBindings: ["depthTexture"],
    bindingKey: "depthView",
    uniformBinding: (uniforms, context) => {
      const state = context.uniformState;
      return new Float32Array([
        state.currentFrustum.x,
        state.currentFrustum.y,
        state.log2FarDepthFromNearPlusOne,
        state.frameState.useLogDepth ? 1 : 0,
      ]);
    },
  });
};

/**
 * Creates a post-process stage that applies an effect simulating light flaring a camera lens.
 * <p>
 * This stage has the following uniforms: <code>dirtTexture</code>, <code>starTexture</code>, <code>intensity</code>, <code>distortion</code>, <code>ghostDispersal</code>,
 * <code>haloWidth</code>, <code>dirtAmount</code>, and <code>earthRadius</code>.
 * <ul>
 * <li><code>dirtTexture</code> is a texture sampled to simulate dirt on the lens.</li>
 * <li><code>starTexture</code> is the texture sampled for the star pattern of the flare.</li>
 * <li><code>intensity</code> is a scalar multiplied by the result of the lens flare. The default value is <code>2.0</code>.</li>
 * <li><code>distortion</code> is a scalar value that affects the chromatic effect distortion. The default value is <code>10.0</code>.</li>
 * <li><code>ghostDispersal</code> is a scalar indicating how far the halo effect is from the center of the texture. The default value is <code>0.4</code>.</li>
 * <li><code>haloWidth</code> is a scalar representing the width of the halo  from the ghost dispersal. The default value is <code>0.4</code>.</li>
 * <li><code>dirtAmount</code> is a scalar representing the amount of dirt on the lens. The default value is <code>0.4</code>.</li>
 * <li><code>earthRadius</code> is the maximum radius of the earth. The default value is <code>Ellipsoid.WGS84.maximumRadius</code>.</li>
 * </ul>
 * </p>
 * @return {PostProcessStage} A post-process stage for applying a lens flare effect.
 */
PostProcessStageLibrary.createLensFlareStage = function () {
  return new PostProcessStage({
    name: "czm_lens_flare",
    fragmentShader: LensFlare,
    textureBindings: [
      ...colorBinding,
      { texture: "dirtTexture", sampler: true },
      { texture: "starTexture", sampler: true },
    ],
    uniformBinding: packLensFlareUniforms,
    bindingKey: "lensFlare",
    uniforms: {
      dirtTexture: buildModuleUrl("Assets/Textures/LensFlare/DirtMask.jpg"),
      starTexture: buildModuleUrl("Assets/Textures/LensFlare/StarBurst.jpg"),
      intensity: 2.0,
      distortion: 10.0,
      ghostDispersal: 0.4,
      haloWidth: 0.4,
      dirtAmount: 0.4,
      earthRadius: Ellipsoid.WGS84.maximumRadius,
    },
  });
};
export default PostProcessStageLibrary;
