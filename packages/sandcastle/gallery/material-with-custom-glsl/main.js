// @ts-nocheck

import * as Cesium from "cesium";

const boxSize = 25;

// Use Fabric to supply the base color and WGSL appearance callbacks to
// rotate the geometry and draw moving bands across the box.
function createMaterialAppearance() {
  const material = new Cesium.Material({
    translucent: true,
    fabric: {
      type: "AnimatedBoxColor",
      uniforms: { color: new Cesium.Color(1.0, 1.0, 0.0, 1.0) },
      components: {
        diffuse: "color.rgb",
        alpha: "color.a",
      },
    },
  });

  const appearance = new Cesium.MaterialAppearance({
    material,
    closed: true,
    translucent: true,
    vertexShaderSource: `
      fn vertexMain(input: PrimitiveVertexInput) -> vec3f {
        let camera = appearanceUniforms.cameraPositionMC;
        let position = input.position + camera;
        let angle = appearanceUniforms.frameNumber * 0.01;
        let c = cos(angle);
        let s = sin(angle);
        let xy = mat2x2f(c, s, -s, c) * position.xy;
        return vec3f(xy, position.z) - camera;
      }
    `,
    fragmentShaderSource: `
      fn fragmentMain(input: PrimitiveFragmentInput) -> vec4f {
        let position = input.positionRelativeToEye + appearanceUniforms.cameraPositionMC;
        let boxSize = appearanceUniforms.boxSize;
        let bandWidth = boxSize * 0.1;
        let range = (boxSize * 0.5 - bandWidth) * 100.0;
        let band = f32(i32(appearanceUniforms.frameNumber * 4.0) % i32(range)) / 100.0;
        let distance = abs(abs(position.z) - band);
        if distance < bandWidth {
          let strength = 1.0 - distance / bandWidth;
          return vec4f(vec3f(strength), strength);
        }
        return input.color;
      }
    `,
  });
  appearance.uniforms = {
    frameNumber: 0.0,
    cameraPositionMC: new Cesium.Cartesian3(),
    boxSize,
  };
  return appearance;
}

// Create a Box primitive with custom material appearance.
function createBoxPrimitive(destination, appearance) {
  const boxGeometry = Cesium.BoxGeometry.fromDimensions({
    dimensions: new Cesium.Cartesian3(boxSize, boxSize, boxSize),
  });

  const modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(destination);

  // Wrap the geometry as GeometryInstance.
  const boxInstance = new Cesium.GeometryInstance({
    geometry: boxGeometry,
  });

  // Create a Primitive and add it to the scene.
  const primitive = new Cesium.Primitive({
    geometryInstances: boxInstance,
    appearance: appearance,
    asynchronous: false,
    modelMatrix: modelMatrix,
  });

  return primitive;
}

// Update the appearance and Fabric uniforms before drawing each frame.
const inverseModelMatrix = new Cesium.Matrix4();
function updateAppearance(primitive, camera) {
  const { appearance, modelMatrix } = primitive;
  const time = appearance.uniforms.frameNumber++;
  const { color } = appearance.material.uniforms;
  color.red = Math.sin(time * 0.01) ** 2 / 1.5;
  color.green = Math.sin(time * 0.01 + (2 * Math.PI) / 3) ** 2 / 1.5;
  color.blue = Math.sin(time * 0.01 + (4 * Math.PI) / 3) ** 2 / 1.5;
  Cesium.Matrix4.inverseTransformation(modelMatrix, inverseModelMatrix);
  Cesium.Matrix4.multiplyByPoint(
    inverseModelMatrix,
    camera.positionWC,
    appearance.uniforms.cameraPositionMC,
  );
}

const viewer = await Cesium.Viewer.create("cesiumContainer", {
  scene3DOnly: true,
});
const scene = viewer.scene;

viewer.clock.currentTime.secondsOfDay = 65398;
scene.globe.enableLighting = true;
scene.fog.enabled = true;

const destination = {
  x: -2280236.925141378,
  y: 5006991.049189922,
  z: 3215839.258024074,
};

const appearance = createMaterialAppearance();
const primitive = createBoxPrimitive(destination, appearance);
scene.preRender.addEventListener(() => {
  updateAppearance(primitive, scene.camera);
});

viewer.scene.primitives.add(primitive);
viewer.camera.lookAt(
  destination,
  new Cesium.HeadingPitchRange(6.283185307179577, -0.4706003213405664, 100),
);
