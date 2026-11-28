import * as Cesium from "cesium";
import Sandcastle from "Sandcastle";

const viewer = await Cesium.Viewer.create("cesiumContainer", {
  terrain: Cesium.Terrain.fromWorldTerrain(),
  timeline: false,
  animation: false,
  baseLayerPicker: false,
  sceneModePicker: false,
});

// Height-based colorization: colors cycle through the rainbow every 10 metres.
// The splat model frame is an east-north-up frame centered on the tileset's
// bounding sphere, so positionMC.z is the height relative to that center.
// u_referenceHeight (the ellipsoidal height of that center) converts it to
// height above the ellipsoid, without the float precision loss of working
// with world (ECEF) coordinates.
const heightShader = new Cesium.CustomShader({
  uniforms: {
    u_referenceHeight: {
      type: Cesium.UniformType.FLOAT,
      value: 0.0,
    },
  },
  fragmentShaderText: `
    fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
      let height = fsInput.attributes.positionMC.z + customUniforms.u_referenceHeight;
      let t = fract(height / 10.0);
      let colors = array(
        vec3f(0.0, 0.0, 1.0),
        vec3f(0.0, 1.0, 1.0),
        vec3f(0.0, 1.0, 0.0),
        vec3f(1.0, 1.0, 0.0),
        vec3f(1.0, 0.0, 0.0),
      );
      let segment = t * 4.0;
      let index = u32(segment);
      (*material).diffuse = mix(colors[index], colors[index + 1u], fract(segment));
    }
  `,
});

// Classification-based colorization: splats are tinted according to a
// per-splat classification code read from the first feature ID set
// (fsInput.attributes.featureId_0, from the _FEATURE_ID_0 vertex attribute).
// Requires a dataset that contains EXT_mesh_features feature IDs.
const classificationShader = new Cesium.CustomShader({
  fragmentShaderText: `
    fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>) {
      let classification = fsInput.attributes.featureId_0;
      if classification != 0 {
        let palette = array(
          vec3f(1.0, 0.0, 0.0),
          vec3f(1.0, 0.5, 0.0),
          vec3f(1.0, 1.0, 0.0),
          vec3f(0.0, 1.0, 0.0),
          vec3f(0.0, 1.0, 0.5),
          vec3f(0.0, 1.0, 1.0),
          vec3f(0.0, 0.5, 1.0),
          vec3f(0.0, 0.0, 1.0),
          vec3f(0.5, 0.0, 1.0),
          vec3f(1.0, 0.0, 1.0),
        );
        let labelColor = palette[(classification - 1) % 10];
        (*material).diffuse = mix((*material).diffuse, labelColor, 0.5);
      }
    }
  `,
});

// Position the (non-georeferenced) tileset at the substation location
const substationPosition = Cesium.Cartesian3.fromDegrees(
  4.665889, // longitude
  45.250167, // latitude
  100.0, // height in metres
);
const modelMatrix =
  Cesium.Transforms.eastNorthUpToFixedFrame(substationPosition);

let tileset;
try {
  tileset = await Cesium.Cesium3DTileset.fromIonAssetId(5871434, {
    modelMatrix,
  });
  viewer.scene.primitives.add(tileset);

  heightShader.setUniform(
    "u_referenceHeight",
    Cesium.Cartographic.fromCartesian(tileset.boundingSphere.center).height,
  );

  viewer.zoomTo(
    tileset,
    new Cesium.HeadingPitchRange(
      Cesium.Math.toRadians(0.0),
      Cesium.Math.toRadians(-25.0),
      200.0,
    ),
  );
} catch (error) {
  console.log(`Error loading tileset: ${error}`);
}

Sandcastle.addToolbarMenu([
  {
    text: "Original",
    onselect: function () {
      tileset.customShader = undefined;
    },
  },

  {
    text: "Height",
    onselect: function () {
      tileset.customShader = heightShader;
    },
  },
  {
    text: "Classification",
    onselect: function () {
      tileset.customShader = classificationShader;
    },
  },
]);
