// @ts-nocheck

import * as Cesium from "cesium";
import Sandcastle from "Sandcastle";

const viewer = await Cesium.Viewer.create("cesiumContainer", {
  shouldAnimate: true,
});

const colorShader = new Cesium.CustomShader({
  lightingModel: Cesium.LightingModel.UNLIT,
  fragmentShaderText: `
            // Color tiles by distance to the camera
            fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>)
            {
                (*material).diffuse = vec3f(0.0, 0.0, 1.0);
                (*material).diffuse.g = -fsInput.attributes.positionEC.z / 1.0e4;
            }`,
});

let tileset = null;
try {
  tileset = await Cesium.Cesium3DTileset.fromIonAssetId(75343, {
    customShader: colorShader,
  });
  viewer.scene.primitives.add(tileset);
} catch (error) {
  console.log(`Error loading tileset: ${error}`);
}

const initialPosition = Cesium.Cartesian3.fromDegrees(
  -74.01881302800248,
  40.69114333714821,
  753,
);
const initialOrientation = Cesium.HeadingPitchRoll.fromDegrees(
  21.27879878293835,
  -21.34390550872461,
  0.0716951918898415,
);
viewer.scene.camera.setView({
  destination: initialPosition,
  orientation: initialOrientation,
  endTransform: Cesium.Matrix4.IDENTITY,
});

const startTime = Cesium.JulianDate.clone(viewer.clock.currentTime);
let stripeShader;
viewer.scene.preRender.addEventListener((scene, time) => {
  if (stripeShader !== undefined && tileset?.customShader === stripeShader) {
    stripeShader.setUniform(
      "u_time",
      Cesium.JulianDate.secondsDifference(time, startTime),
    );
  }
});

const options = [
  {
    text: "Color",
    onselect: function () {
      tileset.customShader = colorShader;
    },
  },
  {
    text: "Stripes",
    onselect: function () {
      stripeShader ??= new Cesium.CustomShader({
        uniforms: {
          // elapsed time in seconds for animation
          u_time: {
            type: Cesium.UniformType.FLOAT,
            value: 0,
          },
          // user-defined texture
          u_stripes: {
            type: Cesium.UniformType.SAMPLER_2D,
            value: new Cesium.TextureUniform({
              url: "../../SampleData/cesium_stripes.png",
            }),
          },
        },
        // Apply the texture to the model, but move the texture coordinates
        // a bit over time so it's animated.
        fragmentShaderText: `
                  fn fragmentMain(fsInput: FragmentInput, material: ptr<function, ModelMaterial>)
                  {
                      let texCoord = vec2f(fsInput.attributes.positionMC.y / 100.0 + 0.1 * customUniforms.u_time, 0.0);
                      (*material).diffuse = textureSample(u_stripes, u_stripesSampler, texCoord).rgb;
                  }`,
      });
      tileset.customShader = stripeShader;
    },
  },
  {
    text: "None",
    onselect: function () {
      tileset.customShader = null;
    },
  },
];

Sandcastle.addToolbarMenu(options);
