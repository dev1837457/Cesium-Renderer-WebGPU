import * as Cesium from "cesium";

const viewer = await Cesium.Viewer.create("cesiumContainer", {
  shouldAnimate: true,
});
const scene = viewer.scene;

const position = Cesium.Cartesian3.fromDegrees(-123.0744619, 44.0503706);
const url = "../../SampleData/models/CesiumMan/Cesium_Man.glb";
const entity = viewer.entities.add({
  name: url,
  position: position,
  model: {
    uri: url,
  },
});
viewer.trackedEntity = entity;

const colorBindings = `
  @group(0) @binding(0) var colorTexture: texture_2d<f32>;
  @group(0) @binding(1) var colorSampler: sampler;
`;

const fragmentShaderSource = `
  ${colorBindings}

  @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    return textureSample(colorTexture, colorSampler, uv);
  }
`;

const selectedFragmentShader = `
  ${colorBindings}
  @group(0) @binding(2) var idTexture: texture_2d<f32>;
  @group(0) @binding(3) var selectedIds: texture_2d<f32>;
  const highlight = vec4f(1.0, 0.0, 0.0, 0.5);

  @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let color = textureSample(colorTexture, colorSampler, uv);
    let size = vec2i(textureDimensions(idTexture));
    let pixel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - 1);
    let id = textureLoad(idTexture, pixel, 0);
    for (var i = 0; i < i32(textureDimensions(selectedIds).x); i++) {
      if all(id == textureLoad(selectedIds, vec2i(i, 0), 0)) {
        return vec4f(mix(color.rgb, highlight.rgb, highlight.a), 1.0);
      }
    }
    return color;
  }
`;

const stage = scene.postProcessStages.add(
  new Cesium.PostProcessStage({
    fragmentShader: fragmentShaderSource,
    selectedFragmentShader,
    textureBindings: [{ texture: "colorTexture", sampler: true }],
  }),
);
stage.selected = [];

const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
handler.setInputAction(async function (movement) {
  const pickedObject = /** @type {{primitive: object} | undefined} */ (
    await scene.pick(movement.endPosition)
  );
  if (Cesium.defined(pickedObject)) {
    stage.selected = [pickedObject.primitive];
  } else {
    stage.selected = [];
  }
}, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
