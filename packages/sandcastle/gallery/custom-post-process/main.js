import * as Cesium from "cesium";

const viewer = await Cesium.Viewer.create("cesiumContainer", {
  shouldAnimate: true,
});

const position = Cesium.Cartesian3.fromDegrees(-123.0744619, 44.0503706);
const url = "../../SampleData/models/CesiumMan/Cesium_Man.glb";
viewer.trackedEntity = viewer.entities.add({
  name: url,
  position: position,
  model: {
    uri: url,
  },
});

const fragmentShaderSource = `
  @group(0) @binding(0) var colorTexture: texture_2d<f32>;
  @group(0) @binding(1) var colorSampler: sampler;
  @group(0) @binding(2) var<uniform> pixelRatio: f32;

  @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let step = pixelRatio / vec2f(textureDimensions(colorTexture));
    let block = step * 8.0;
    let origin = floor(uv / block) * block;
    var average = vec3f(0.0);
    for (var x = 0; x < 16; x++) {
      for (var y = 0; y < 16; y++) {
        average += textureSampleLevel(colorTexture, colorSampler, origin + step * vec2f(f32(x), f32(y)), 0.0).rgb;
      }
    }
    return vec4f(average / 256.0, 1.0);
  }
`;
viewer.scene.postProcessStages.add(
  new Cesium.PostProcessStage({
    fragmentShader: fragmentShaderSource,
    textureBindings: [{ texture: "colorTexture", sampler: true }],
    uniformBinding: (_, context) =>
      new Float32Array([context.uniformState.pixelRatio, 0, 0, 0]),
  }),
);
