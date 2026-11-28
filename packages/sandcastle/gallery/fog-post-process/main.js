// @ts-nocheck

import * as Cesium from "cesium";

const viewer = await Cesium.Viewer.create("cesiumContainer");

viewer.scene.camera.setView({
  destination: new Cesium.Cartesian3(
    1216356.033078094,
    -4736402.278325668,
    4081270.375520902,
  ),
  orientation: new Cesium.HeadingPitchRoll(
    0.08033365594766728,
    -0.29519015695063455,
    0.00027759141518046704,
  ),
  endTransform: Cesium.Matrix4.IDENTITY,
});

const fragmentShaderSource = `
  struct FogUniforms {
    inverseProjection: mat4x4f,
    frustum: vec4f,
    byDistance: vec4f,
    color: vec4f,
  }

  @group(0) @binding(0) var colorTexture: texture_2d<f32>;
  @group(0) @binding(1) var colorSampler: sampler;
  @group(0) @binding(2) var depthTexture: texture_depth_2d;
  @group(0) @binding(3) var<uniform> fog: FogUniforms;

  fn eyeDistance(uv: vec2f) -> f32 {
    let size = vec2i(textureDimensions(depthTexture));
    let pixel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1);
    let depth = textureLoad(depthTexture, pixel, 0);
    if depth >= 1.0 { return fog.frustum.y; }
    if fog.frustum.w != 0.0 {
      return exp2(depth * fog.frustum.z) - 1.0 + fog.frustum.x;
    }
    let ndc = uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
    let eye = fog.inverseProjection * vec4f(ndc, depth * 2.0 - 1.0, 1.0);
    return -eye.z / eye.w;
  }

  @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let sceneColor = textureSample(colorTexture, colorSampler, uv);
    let t = clamp((eyeDistance(uv) - fog.byDistance.x) /
                  (fog.byDistance.z - fog.byDistance.x), 0.0, 1.0);
    let amount = mix(fog.byDistance.y, fog.byDistance.w, t) * fog.color.a;
    return vec4f(mix(sceneColor.rgb, fog.color.rgb, amount),
                 amount + sceneColor.a * (1.0 - amount));
  }
`;

const fogUniforms = new Float32Array(28);
viewer.scene.postProcessStages.add(
  new Cesium.PostProcessStage({
    fragmentShader: fragmentShaderSource,
    textureBindings: [
      { texture: "colorTexture", sampler: true },
      "depthTexture",
    ],
    uniformBinding(uniforms, context) {
      const state = context.uniformState;
      Cesium.Matrix4.pack(state.inverseProjection, fogUniforms, 0);
      fogUniforms.set(
        [
          state.currentFrustum.x,
          state.currentFrustum.y,
          state.log2FarDepthFromNearPlusOne,
          Number(state.frameState.useLogDepth),
        ],
        16,
      );
      Cesium.Cartesian4.pack(uniforms.fogByDistance(), fogUniforms, 20);
      Cesium.Color.pack(uniforms.fogColor(), fogUniforms, 24);
      return fogUniforms;
    },
    uniforms: {
      fogByDistance: new Cesium.Cartesian4(10, 0.0, 200, 1.0),
      fogColor: Cesium.Color.BLACK,
    },
  }),
);

try {
  const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(40866);
  viewer.scene.primitives.add(tileset);
} catch (error) {
  console.log(`Error loading tileset: ${error}`);
}
