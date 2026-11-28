import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  Ellipsoid,
  GeographicProjection,
  Matrix4,
  OrthographicFrustum,
  OrthographicOffCenterFrustum,
} from "@cesium/core";
import {
  DirectionalLight,
  DynamicAtmosphereLightingType,
  Fog,
  Pass,
  Texture,
  SceneMode,
} from "../../index.js";
import createCamera from "../../../../Specs/createCamera.js";
import { createWebGPUContext } from "../../../../Specs/createContext.js";
import createFrameState from "../../../../Specs/createFrameState.js";
import {
  expectWebGPUPixels,
  readWebGPUPixels,
} from "../../../../Specs/webgpu.js";
import AutomaticUniforms from "../../Source/Renderer/AutomaticUniforms.js";
import createCustomShaderUniforms from "../../Source/Scene/Model/CustomShaderUniforms.js";
import CzmBuiltins from "../../Source/Shaders/Builtin/CzmBuiltins.js";

describe(
  "Renderer/AutomaticUniforms",
  function () {
    let context;
    const shaderConstants = {
      czm_sceneMode2D: SceneMode.SCENE2D,
      czm_sceneModeColumbusView: SceneMode.COLUMBUS_VIEW,
      czm_sceneMode3D: SceneMode.SCENE3D,
      czm_sceneModeMorphing: SceneMode.MORPHING,
    };

    beforeAll(async function () {
      context = await createWebGPUContext();
    });

    afterAll(function () {
      if (context !== undefined) {
        context.uniformState.globeDepthTexture?.destroy();
        context.destroyForSpecs();
      }
    });

    async function expectUniforms({ fragmentShader, modelMatrix }) {
      const { uniformState } = context;
      const names = new Set(fragmentShader.match(/\bczm_\w+/g));
      const uniforms = {};
      const uniformMap = {};
      const constants = [];
      for (const name of names) {
        const automatic = AutomaticUniforms[name];
        if (automatic === undefined) {
          constants.push(
            `const ${name} = ${shaderConstants[name].toFixed(1)};`,
          );
          continue;
        }
        const type = automatic.getType();
        uniforms[name] = { type };
        uniformMap[name] = () => automatic.getValue(uniformState);
        if (type !== "sampler2D") {
          fragmentShader = fragmentShader.replaceAll(
            new RegExp(`\\b${name}\\b`, "g"),
            `frameUniforms.${name}`,
          );
        }
      }

      const bindings = createCustomShaderUniforms(
        { uniforms, uniformMap },
        fragmentShader,
        0,
        "frameUniforms",
      );
      const command = context.createViewportQuadCommand(
        `${constants.join("\n")}\n${bindings.source}\n${fragmentShader}`,
        {
          modelMatrix,
          bindingKey: "automatic-uniform-spec",
          getBindGroups(pipeline) {
            const entries = [];
            bindings.bind(context, entries);
            if (entries.length === 0) {
              return [];
            }
            return [
              context.device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries,
              }),
            ];
          },
        },
      );
      try {
        const pixels = await readWebGPUPixels(context, () =>
          command.execute(context),
        );
        expectWebGPUPixels(pixels, [255, 255, 255, 255]);
      } finally {
        command.shaderProgram.destroy();
      }
    }

    function createMockCamera(
      view,
      projection,
      infiniteProjection,
      position,
      direction,
      right,
      up,
    ) {
      return {
        viewMatrix: view ?? Matrix4.clone(Matrix4.IDENTITY),
        inverseViewMatrix: Matrix4.inverseTransformation(
          view ?? Matrix4.clone(Matrix4.IDENTITY),
          new Matrix4(),
        ),
        frustum: {
          near: 1.0,
          far: 1000.0,
          top: 2.0,
          bottom: -2.0,
          left: -1.0,
          right: 1.0,
          projectionMatrix: projection ?? Matrix4.clone(Matrix4.IDENTITY),
          infiniteProjectionMatrix:
            infiniteProjection ?? Matrix4.clone(Matrix4.IDENTITY),
          computeCullingVolume: function () {
            return undefined;
          },
          getPixelSize: function () {
            return new Cartesian2(1.0, 0.1);
          },
        },
        position: position ?? Cartesian3.clone(Cartesian3.ZERO),
        positionWC: position ?? Cartesian3.clone(Cartesian3.ZERO),
        directionWC: direction ?? Cartesian3.clone(Cartesian3.UNIT_Z),
        rightWC: right ?? Cartesian3.clone(Cartesian3.UNIT_X),
        upWC: up ?? Cartesian3.clone(Cartesian3.UNIT_Y),
        positionCartographic: new Cartographic(0.0, 0.0, 10.0),
      };
    }

    it("can declare automatic uniforms", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_viewport.x == 0.0) && (czm_viewport.y == 0.0) && (czm_viewport.z == 1.0) && (czm_viewport.w == 1.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewport", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_viewport.x == 0.0) && (czm_viewport.y == 0.0) && (czm_viewport.z == 1.0) && (czm_viewport.w == 1.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewportOrthographic", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_viewportOrthographic[0][0] != 0.0) && (czm_viewportOrthographic[1][0] == 0.0) && (czm_viewportOrthographic[2][0] == 0.0) && (czm_viewportOrthographic[3][0] != 0.0);
          let b1 = (czm_viewportOrthographic[0][1] == 0.0) && (czm_viewportOrthographic[1][1] != 0.0) && (czm_viewportOrthographic[2][1] == 0.0) && (czm_viewportOrthographic[3][1] != 0.0);
          let b2 = (czm_viewportOrthographic[0][2] == 0.0) && (czm_viewportOrthographic[1][2] == 0.0) && (czm_viewportOrthographic[2][2] != 0.0) && (czm_viewportOrthographic[3][2] != 0.0);
          let b3 = (czm_viewportOrthographic[0][3] == 0.0) && (czm_viewportOrthographic[1][3] == 0.0) && (czm_viewportOrthographic[2][3] == 0.0) && (czm_viewportOrthographic[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewportTransformation", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_viewportTransformation[0][0] != 0.0) && (czm_viewportTransformation[1][0] == 0.0) && (czm_viewportTransformation[2][0] == 0.0) && (czm_viewportTransformation[3][0] != 0.0);
          let b1 = (czm_viewportTransformation[0][1] == 0.0) && (czm_viewportTransformation[1][1] != 0.0) && (czm_viewportTransformation[2][1] == 0.0) && (czm_viewportTransformation[3][1] != 0.0);
          let b2 = (czm_viewportTransformation[0][2] == 0.0) && (czm_viewportTransformation[1][2] == 0.0) && (czm_viewportTransformation[2][2] != 0.0) && (czm_viewportTransformation[3][2] != 0.0);
          let b3 = (czm_viewportTransformation[0][3] == 0.0) && (czm_viewportTransformation[1][3] == 0.0) && (czm_viewportTransformation[2][3] == 0.0) && (czm_viewportTransformation[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_globeDepthTexture", async function () {
      context.uniformState.globeDepthTexture = new Texture({
        context: context,
        source: {
          width: 1,
          height: 1,
          arrayBufferView: new Uint8Array([255, 255, 255, 255]),
        },
      });
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(textureLoad(czm_globeDepthTexture, vec2i(0), 0).r == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_model", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_model[0][0] ==  1.0) && (czm_model[1][0] ==  2.0) && (czm_model[2][0] ==  3.0) && (czm_model[3][0] ==  4.0);
          let b1 = (czm_model[0][1] ==  5.0) && (czm_model[1][1] ==  6.0) && (czm_model[2][1] ==  7.0) && (czm_model[3][1] ==  8.0);
          let b2 = (czm_model[0][2] ==  9.0) && (czm_model[1][2] == 10.0) && (czm_model[2][2] == 11.0) && (czm_model[3][2] == 12.0);
          let b3 = (czm_model[0][3] == 13.0) && (czm_model[1][3] == 14.0) && (czm_model[2][3] == 15.0) && (czm_model[3][3] == 16.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        1.0,
        2.0,
        3.0,
        4.0,
        5.0,
        6.0,
        7.0,
        8.0,
        9.0,
        10.0,
        11.0,
        12.0,
        13.0,
        14.0,
        15.0,
        16.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseModel", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseModel[0][0] ==  0.0) && (czm_inverseModel[1][0] == 1.0) && (czm_inverseModel[2][0] == 0.0) && (czm_inverseModel[3][0] == -2.0);
          let b1 = (czm_inverseModel[0][1] == -1.0) && (czm_inverseModel[1][1] == 0.0) && (czm_inverseModel[2][1] == 0.0) && (czm_inverseModel[3][1] ==  1.0);
          let b2 = (czm_inverseModel[0][2] ==  0.0) && (czm_inverseModel[1][2] == 0.0) && (czm_inverseModel[2][2] == 1.0) && (czm_inverseModel[3][2] ==  0.0);
          let b3 = (czm_inverseModel[0][3] ==  0.0) && (czm_inverseModel[1][3] == 0.0) && (czm_inverseModel[2][3] == 0.0) && (czm_inverseModel[3][3] ==  1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        0.0,
        -1.0,
        0.0,
        1.0,
        1.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_view", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_view[0][0] ==  1.0) && (czm_view[1][0] ==  2.0) && (czm_view[2][0] ==  3.0) && (czm_view[3][0] ==  4.0);
          let b1 = (czm_view[0][1] ==  5.0) && (czm_view[1][1] ==  6.0) && (czm_view[2][1] ==  7.0) && (czm_view[3][1] ==  8.0);
          let b2 = (czm_view[0][2] ==  9.0) && (czm_view[1][2] == 10.0) && (czm_view[2][2] == 11.0) && (czm_view[3][2] == 12.0);
          let b3 = (czm_view[0][3] == 13.0) && (czm_view[1][3] == 14.0) && (czm_view[2][3] == 15.0) && (czm_view[3][3] == 16.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_view3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_view3D[0][0] ==  1.0) && (czm_view3D[1][0] ==  2.0) && (czm_view3D[2][0] ==  3.0) && (czm_view3D[3][0] ==  4.0);
          let b1 = (czm_view3D[0][1] ==  5.0) && (czm_view3D[1][1] ==  6.0) && (czm_view3D[2][1] ==  7.0) && (czm_view3D[3][1] ==  8.0);
          let b2 = (czm_view3D[0][2] ==  9.0) && (czm_view3D[1][2] == 10.0) && (czm_view3D[2][2] == 11.0) && (czm_view3D[3][2] == 12.0);
          let b3 = (czm_view3D[0][3] == 13.0) && (czm_view3D[1][3] == 14.0) && (czm_view3D[2][3] == 15.0) && (czm_view3D[3][3] == 16.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewRotation", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_viewRotation[0][0] ==  1.0) && (czm_viewRotation[1][0] ==  2.0) && (czm_viewRotation[2][0] ==  3.0);
          let b1 = (czm_viewRotation[0][1] ==  5.0) && (czm_viewRotation[1][1] ==  6.0) && (czm_viewRotation[2][1] ==  7.0);
          let b2 = (czm_viewRotation[0][2] ==  9.0) && (czm_viewRotation[1][2] == 10.0) && (czm_viewRotation[2][2] == 11.0);
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewRotation3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_viewRotation3D[0][0] ==  1.0) && (czm_viewRotation3D[1][0] ==  2.0) && (czm_viewRotation3D[2][0] ==  3.0);
          let b1 = (czm_viewRotation3D[0][1] ==  5.0) && (czm_viewRotation3D[1][1] ==  6.0) && (czm_viewRotation3D[2][1] ==  7.0);
          let b2 = (czm_viewRotation3D[0][2] ==  9.0) && (czm_viewRotation3D[1][2] == 10.0) && (czm_viewRotation3D[2][2] == 11.0);
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseView", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              0.0,
              -1.0,
              0.0,
              7.0,
              1.0,
              0.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseView[0][0] ==  0.0) && (czm_inverseView[1][0] == 1.0) && (czm_inverseView[2][0] == 0.0) && (czm_inverseView[3][0] == -8.0) &&    (czm_inverseView[0][1] == -1.0) && (czm_inverseView[1][1] == 0.0) && (czm_inverseView[2][1] == 0.0) && (czm_inverseView[3][1] ==  7.0) &&    (czm_inverseView[0][2] ==  0.0) && (czm_inverseView[1][2] == 0.0) && (czm_inverseView[2][2] == 1.0) && (czm_inverseView[3][2] ==  0.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseView3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              0.0,
              -1.0,
              0.0,
              7.0,
              1.0,
              0.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseView3D[0][0] ==  0.0) && (czm_inverseView3D[1][0] == 1.0) && (czm_inverseView3D[2][0] == 0.0) && (czm_inverseView3D[3][0] == -8.0) &&    (czm_inverseView3D[0][1] == -1.0) && (czm_inverseView3D[1][1] == 0.0) && (czm_inverseView3D[2][1] == 0.0) && (czm_inverseView3D[3][1] ==  7.0) &&    (czm_inverseView3D[0][2] ==  0.0) && (czm_inverseView3D[1][2] == 0.0) && (czm_inverseView3D[2][2] == 1.0) && (czm_inverseView3D[3][2] ==  0.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseViewRotation", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              0.0,
              -1.0,
              0.0,
              7.0,
              1.0,
              0.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseViewRotation[0][0] ==  0.0) && (czm_inverseViewRotation[1][0] == 1.0) && (czm_inverseViewRotation[2][0] == 0.0) &&     (czm_inverseViewRotation[0][1] == -1.0) && (czm_inverseViewRotation[1][1] == 0.0) && (czm_inverseViewRotation[2][1] == 0.0) &&     (czm_inverseViewRotation[0][2] ==  0.0) && (czm_inverseViewRotation[1][2] == 0.0) && (czm_inverseViewRotation[2][2] == 1.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseViewRotation3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              0.0,
              -1.0,
              0.0,
              7.0,
              1.0,
              0.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseViewRotation3D[0][0] ==  0.0) && (czm_inverseViewRotation3D[1][0] == 1.0) && (czm_inverseViewRotation3D[2][0] == 0.0) &&     (czm_inverseViewRotation3D[0][1] == -1.0) && (czm_inverseViewRotation3D[1][1] == 0.0) && (czm_inverseViewRotation3D[2][1] == 0.0) &&     (czm_inverseViewRotation3D[0][2] ==  0.0) && (czm_inverseViewRotation3D[1][2] == 0.0) && (czm_inverseViewRotation3D[2][2] == 1.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_projection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            undefined,
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_projection[0][0] ==  1.0) && (czm_projection[1][0] ==  2.0) && (czm_projection[2][0] ==  3.0) && (czm_projection[3][0] ==  4.0);
          let b1 = (czm_projection[0][1] ==  5.0) && (czm_projection[1][1] ==  6.0) && (czm_projection[2][1] ==  7.0) && (czm_projection[3][1] ==  8.0);
          let b2 = (czm_projection[0][2] ==  9.0) && (czm_projection[1][2] == 10.0) && (czm_projection[2][2] == 11.0) && (czm_projection[3][2] == 12.0);
          let b3 = (czm_projection[0][3] == 13.0) && (czm_projection[1][3] == 14.0) && (czm_projection[2][3] == 15.0) && (czm_projection[3][3] == 16.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            undefined,
            new Matrix4(
              0.0,
              -1.0,
              0.0,
              1.0,
              1.0,
              0.0,
              0.0,
              2.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseProjection[0][0] ==  0.0) && (czm_inverseProjection[1][0] == 1.0) && (czm_inverseProjection[2][0] == 0.0) && (czm_inverseProjection[3][0] == -2.0);
          let b1 = (czm_inverseProjection[0][1] == -1.0) && (czm_inverseProjection[1][1] == 0.0) && (czm_inverseProjection[2][1] == 0.0) && (czm_inverseProjection[3][1] ==  1.0);
          let b2 = (czm_inverseProjection[0][2] ==  0.0) && (czm_inverseProjection[1][2] == 0.0) && (czm_inverseProjection[2][2] == 1.0) && (czm_inverseProjection[3][2] ==  0.0);
          let b3 = (czm_inverseProjection[0][3] ==  0.0) && (czm_inverseProjection[1][3] == 0.0) && (czm_inverseProjection[2][3] == 0.0) && (czm_inverseProjection[3][3] ==  1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseProjection in 2D", async function () {
      const frameState = createFrameState(
        context,
        createMockCamera(
          undefined,
          new Matrix4(
            0.0,
            -1.0,
            0.0,
            1.0,
            1.0,
            0.0,
            0.0,
            2.0,
            0.0,
            0.0,
            1.0,
            0.0,
            0.0,
            0.0,
            0.0,
            1.0,
          ),
        ),
      );
      frameState.mode = SceneMode.SCENE2D;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseProjection[0][0] == 0.0) && (czm_inverseProjection[1][0] == 0.0) && (czm_inverseProjection[2][0] == 0.0) && (czm_inverseProjection[3][0] == 0.0);
          let b1 = (czm_inverseProjection[0][1] == 0.0) && (czm_inverseProjection[1][1] == 0.0) && (czm_inverseProjection[2][1] == 0.0) && (czm_inverseProjection[3][1] == 0.0);
          let b2 = (czm_inverseProjection[0][2] == 0.0) && (czm_inverseProjection[1][2] == 0.0) && (czm_inverseProjection[2][2] == 0.0) && (czm_inverseProjection[3][2] == 0.0);
          let b3 = (czm_inverseProjection[0][3] == 0.0) && (czm_inverseProjection[1][3] == 0.0) && (czm_inverseProjection[2][3] == 0.0) && (czm_inverseProjection[3][3] == 0.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseProjection in 3D with orthographic projection", async function () {
      const frameState = createFrameState(
        context,
        createMockCamera(
          undefined,
          new Matrix4(
            0.0,
            -1.0,
            0.0,
            1.0,
            1.0,
            0.0,
            0.0,
            2.0,
            0.0,
            0.0,
            1.0,
            0.0,
            0.0,
            0.0,
            0.0,
            1.0,
          ),
        ),
      );
      const frustum = new OrthographicFrustum();
      frustum.aspectRatio = 1.0;
      frustum.width = 1.0;
      frameState.camera.frustum = frustum;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseProjection[0][0] == 0.0) && (czm_inverseProjection[1][0] == 0.0) && (czm_inverseProjection[2][0] == 0.0) && (czm_inverseProjection[3][0] == 0.0);
          let b1 = (czm_inverseProjection[0][1] == 0.0) && (czm_inverseProjection[1][1] == 0.0) && (czm_inverseProjection[2][1] == 0.0) && (czm_inverseProjection[3][1] == 0.0);
          let b2 = (czm_inverseProjection[0][2] == 0.0) && (czm_inverseProjection[1][2] == 0.0) && (czm_inverseProjection[2][2] == 0.0) && (czm_inverseProjection[3][2] == 0.0);
          let b3 = (czm_inverseProjection[0][3] == 0.0) && (czm_inverseProjection[1][3] == 0.0) && (czm_inverseProjection[2][3] == 0.0) && (czm_inverseProjection[3][3] == 0.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_infiniteProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            undefined,
            undefined,
            new Matrix4(
              1.0,
              2.0,
              3.0,
              4.0,
              5.0,
              6.0,
              7.0,
              8.0,
              9.0,
              10.0,
              11.0,
              12.0,
              13.0,
              14.0,
              15.0,
              16.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_infiniteProjection[0][0] ==  1.0) && (czm_infiniteProjection[1][0] ==  2.0) && (czm_infiniteProjection[2][0] ==  3.0) && (czm_infiniteProjection[3][0] ==  4.0);
          let b1 = (czm_infiniteProjection[0][1] ==  5.0) && (czm_infiniteProjection[1][1] ==  6.0) && (czm_infiniteProjection[2][1] ==  7.0) && (czm_infiniteProjection[3][1] ==  8.0);
          let b2 = (czm_infiniteProjection[0][2] ==  9.0) && (czm_infiniteProjection[1][2] == 10.0) && (czm_infiniteProjection[2][2] == 11.0) && (czm_infiniteProjection[3][2] == 12.0);
          let b3 = (czm_infiniteProjection[0][3] == 13.0) && (czm_infiniteProjection[1][3] == 14.0) && (czm_infiniteProjection[2][3] == 15.0) && (czm_infiniteProjection[3][3] == 16.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_modelView", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              0.0,
              1.0,
              1.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelView[0][0] == 2.0) && (czm_modelView[1][0] == 0.0) && (czm_modelView[2][0] == 0.0) && (czm_modelView[3][0] == 1.0);
          let b1 = (czm_modelView[0][1] == 0.0) && (czm_modelView[1][1] == 2.0) && (czm_modelView[2][1] == 0.0) && (czm_modelView[3][1] == 1.0);
          let b2 = (czm_modelView[0][2] == 0.0) && (czm_modelView[1][2] == 0.0) && (czm_modelView[2][2] == 2.0) && (czm_modelView[3][2] == 1.0);
          let b3 = (czm_modelView[0][3] == 0.0) && (czm_modelView[1][3] == 0.0) && (czm_modelView[2][3] == 0.0) && (czm_modelView[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_modelView3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              0.0,
              1.0,
              1.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelView3D[0][0] == 2.0) && (czm_modelView3D[1][0] == 0.0) && (czm_modelView3D[2][0] == 0.0) && (czm_modelView3D[3][0] == 1.0);
          let b1 = (czm_modelView3D[0][1] == 0.0) && (czm_modelView3D[1][1] == 2.0) && (czm_modelView3D[2][1] == 0.0) && (czm_modelView3D[3][1] == 1.0);
          let b2 = (czm_modelView3D[0][2] == 0.0) && (czm_modelView3D[1][2] == 0.0) && (czm_modelView3D[2][2] == 2.0) && (czm_modelView3D[3][2] == 1.0);
          let b3 = (czm_modelView3D[0][3] == 0.0) && (czm_modelView3D[1][3] == 0.0) && (czm_modelView3D[2][3] == 0.0) && (czm_modelView3D[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_modelViewRelativeToEye", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              1.0,
              0.0,
              0.0,
              1.0,
              1.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelViewRelativeToEye[0][0] == 2.0) && (czm_modelViewRelativeToEye[1][0] == 0.0) && (czm_modelViewRelativeToEye[2][0] == 0.0) && (czm_modelViewRelativeToEye[3][0] == 0.0);
          let b1 = (czm_modelViewRelativeToEye[0][1] == 0.0) && (czm_modelViewRelativeToEye[1][1] == 2.0) && (czm_modelViewRelativeToEye[2][1] == 0.0) && (czm_modelViewRelativeToEye[3][1] == 0.0);
          let b2 = (czm_modelViewRelativeToEye[0][2] == 0.0) && (czm_modelViewRelativeToEye[1][2] == 0.0) && (czm_modelViewRelativeToEye[2][2] == 2.0) && (czm_modelViewRelativeToEye[3][2] == 0.0);
          let b3 = (czm_modelViewRelativeToEye[0][3] == 0.0) && (czm_modelViewRelativeToEye[1][3] == 0.0) && (czm_modelViewRelativeToEye[2][3] == 0.0) && (czm_modelViewRelativeToEye[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseModelView", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(Matrix4.clone(Matrix4.IDENTITY)),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseModelView[0][0] ==  0.0) && (czm_inverseModelView[1][0] == 1.0) && (czm_inverseModelView[2][0] == 0.0) && (czm_inverseModelView[3][0] == -2.0);
          let b1 = (czm_inverseModelView[0][1] == -1.0) && (czm_inverseModelView[1][1] == 0.0) && (czm_inverseModelView[2][1] == 0.0) && (czm_inverseModelView[3][1] ==  1.0);
          let b2 = (czm_inverseModelView[0][2] ==  0.0) && (czm_inverseModelView[1][2] == 0.0) && (czm_inverseModelView[2][2] == 1.0) && (czm_inverseModelView[3][2] ==  0.0);
          let b3 = (czm_inverseModelView[0][3] ==  0.0) && (czm_inverseModelView[1][3] == 0.0) && (czm_inverseModelView[2][3] == 0.0) && (czm_inverseModelView[3][3] ==  1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        0.0,
        -1.0,
        0.0,
        1.0,
        1.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseModelView3D", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(Matrix4.clone(Matrix4.IDENTITY)),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseModelView3D[0][0] ==  0.0) && (czm_inverseModelView3D[1][0] == 1.0) && (czm_inverseModelView3D[2][0] == 0.0) && (czm_inverseModelView3D[3][0] == -2.0);
          let b1 = (czm_inverseModelView3D[0][1] == -1.0) && (czm_inverseModelView3D[1][1] == 0.0) && (czm_inverseModelView3D[2][1] == 0.0) && (czm_inverseModelView3D[3][1] ==  1.0);
          let b2 = (czm_inverseModelView3D[0][2] ==  0.0) && (czm_inverseModelView3D[1][2] == 0.0) && (czm_inverseModelView3D[2][2] == 1.0) && (czm_inverseModelView3D[3][2] ==  0.0);
          let b3 = (czm_inverseModelView3D[0][3] ==  0.0) && (czm_inverseModelView3D[1][3] == 0.0) && (czm_inverseModelView3D[2][3] == 0.0) && (czm_inverseModelView3D[3][3] ==  1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;
      const m = new Matrix4(
        0.0,
        -1.0,
        0.0,
        1.0,
        1.0,
        0.0,
        0.0,
        2.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_viewProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_viewProjection[0][0] == 1.0) && (czm_viewProjection[1][0] == 0.0) && (czm_viewProjection[2][0] == 0.0) && (czm_viewProjection[3][0] == 0.0);
          let b1 = (czm_viewProjection[0][1] == 0.0) && (czm_viewProjection[1][1] == 1.0) && (czm_viewProjection[2][1] == 0.0) && (czm_viewProjection[3][1] == 8.0);
          let b2 = (czm_viewProjection[0][2] == 0.0) && (czm_viewProjection[1][2] == 0.0) && (czm_viewProjection[2][2] == 1.0) && (czm_viewProjection[3][2] == 9.0);
          let b3 = (czm_viewProjection[0][3] == 0.0) && (czm_viewProjection[1][3] == 0.0) && (czm_viewProjection[2][3] == 0.0) && (czm_viewProjection[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_inverseViewProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseViewProjection[0][0] == 1.0) && (czm_inverseViewProjection[1][0] == 0.0) && (czm_inverseViewProjection[2][0] == 0.0) && (czm_inverseViewProjection[3][0] ==  0.0);
          let b1 = (czm_inverseViewProjection[0][1] == 0.0) && (czm_inverseViewProjection[1][1] == 1.0) && (czm_inverseViewProjection[2][1] == 0.0) && (czm_inverseViewProjection[3][1] == -8.0);
          let b2 = (czm_inverseViewProjection[0][2] == 0.0) && (czm_inverseViewProjection[1][2] == 0.0) && (czm_inverseViewProjection[2][2] == 1.0) && (czm_inverseViewProjection[3][2] == -9.0);
          let b3 = (czm_inverseViewProjection[0][3] == 0.0) && (czm_inverseViewProjection[1][3] == 0.0) && (czm_inverseViewProjection[2][3] == 0.0) && (czm_inverseViewProjection[3][3] ==  1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_modelViewProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelViewProjection[0][0] == 1.0) && (czm_modelViewProjection[1][0] == 0.0) && (czm_modelViewProjection[2][0] == 0.0) && (czm_modelViewProjection[3][0] == 7.0);
          let b1 = (czm_modelViewProjection[0][1] == 0.0) && (czm_modelViewProjection[1][1] == 1.0) && (czm_modelViewProjection[2][1] == 0.0) && (czm_modelViewProjection[3][1] == 8.0);
          let b2 = (czm_modelViewProjection[0][2] == 0.0) && (czm_modelViewProjection[1][2] == 0.0) && (czm_modelViewProjection[2][2] == 1.0) && (czm_modelViewProjection[3][2] == 9.0);
          let b3 = (czm_modelViewProjection[0][3] == 0.0) && (czm_modelViewProjection[1][3] == 0.0) && (czm_modelViewProjection[2][3] == 0.0) && (czm_modelViewProjection[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseModelViewProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_inverseModelViewProjection[0][0] == 1.0) && (czm_inverseModelViewProjection[1][0] == 0.0) && (czm_inverseModelViewProjection[2][0] == 0.0) && (czm_inverseModelViewProjection[3][0] == -7.0);
          let b1 = (czm_inverseModelViewProjection[0][1] == 0.0) && (czm_inverseModelViewProjection[1][1] == 1.0) && (czm_inverseModelViewProjection[2][1] == 0.0) && (czm_inverseModelViewProjection[3][1] == -8.0);
          let b2 = (czm_inverseModelViewProjection[0][2] == 0.0) && (czm_inverseModelViewProjection[1][2] == 0.0) && (czm_inverseModelViewProjection[2][2] == 1.0) && (czm_inverseModelViewProjection[3][2] == -9.0);
          let b3 = (czm_inverseModelViewProjection[0][3] == 0.0) && (czm_inverseModelViewProjection[1][3] == 0.0) && (czm_inverseModelViewProjection[2][3] == 0.0) && (czm_inverseModelViewProjection[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_modelViewProjectionRelativeToEye", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelViewProjectionRelativeToEye[0][0] == 1.0) && (czm_modelViewProjectionRelativeToEye[1][0] == 0.0) && (czm_modelViewProjectionRelativeToEye[2][0] == 0.0) && (czm_modelViewProjectionRelativeToEye[3][0] == 0.0);
          let b1 = (czm_modelViewProjectionRelativeToEye[0][1] == 0.0) && (czm_modelViewProjectionRelativeToEye[1][1] == 1.0) && (czm_modelViewProjectionRelativeToEye[2][1] == 0.0) && (czm_modelViewProjectionRelativeToEye[3][1] == 0.0);
          let b2 = (czm_modelViewProjectionRelativeToEye[0][2] == 0.0) && (czm_modelViewProjectionRelativeToEye[1][2] == 0.0) && (czm_modelViewProjectionRelativeToEye[2][2] == 1.0) && (czm_modelViewProjectionRelativeToEye[3][2] == 9.0);
          let b3 = (czm_modelViewProjectionRelativeToEye[0][3] == 0.0) && (czm_modelViewProjectionRelativeToEye[1][3] == 0.0) && (czm_modelViewProjectionRelativeToEye[2][3] == 0.0) && (czm_modelViewProjectionRelativeToEye[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_modelViewInfiniteProjection", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              8.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
            undefined,
            new Matrix4(
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              0.0,
              0.0,
              0.0,
              0.0,
              1.0,
              9.0,
              0.0,
              0.0,
              0.0,
              1.0,
            ),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = (czm_modelViewInfiniteProjection[0][0] == 1.0) && (czm_modelViewInfiniteProjection[1][0] == 0.0) && (czm_modelViewInfiniteProjection[2][0] == 0.0) && (czm_modelViewInfiniteProjection[3][0] == 7.0);
          let b1 = (czm_modelViewInfiniteProjection[0][1] == 0.0) && (czm_modelViewInfiniteProjection[1][1] == 1.0) && (czm_modelViewInfiniteProjection[2][1] == 0.0) && (czm_modelViewInfiniteProjection[3][1] == 8.0);
          let b2 = (czm_modelViewInfiniteProjection[0][2] == 0.0) && (czm_modelViewInfiniteProjection[1][2] == 0.0) && (czm_modelViewInfiniteProjection[2][2] == 1.0) && (czm_modelViewInfiniteProjection[3][2] == 9.0);
          let b3 = (czm_modelViewInfiniteProjection[0][3] == 0.0) && (czm_modelViewInfiniteProjection[1][3] == 0.0) && (czm_modelViewInfiniteProjection[2][3] == 0.0) && (czm_modelViewInfiniteProjection[3][3] == 1.0);
          return vec4f(f32(b0 && b1 && b2 && b3));
        }
      `;

      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_normal", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_normal[0][0] == 1.0) && (czm_normal[1][0] == 0.0) && (czm_normal[2][0] == 0.0) &&     (czm_normal[0][1] == 0.0) && (czm_normal[1][1] == 1.0) && (czm_normal[2][1] == 0.0) &&     (czm_normal[0][2] == 0.0) && (czm_normal[1][2] == 0.0) && (czm_normal[2][2] == 1.0)));
        }
      `;
      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        8.0,
        0.0,
        0.0,
        1.0,
        9.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseNormal", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseNormal[0][0] ==  0.0) && (czm_inverseNormal[1][0] == 1.0) && (czm_inverseNormal[2][0] == 0.0) &&     (czm_inverseNormal[0][1] == -1.0) && (czm_inverseNormal[1][1] == 0.0) && (czm_inverseNormal[2][1] == 0.0) &&     (czm_inverseNormal[0][2] ==  0.0) && (czm_inverseNormal[1][2] == 0.0) && (czm_inverseNormal[2][2] == 1.0)));
        }
      `;
      const m = new Matrix4(
        0.0,
        -1.0,
        0.0,
        7.0,
        1.0,
        0.0,
        0.0,
        8.0,
        0.0,
        0.0,
        1.0,
        9.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_normal3D", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_normal3D[0][0] == 1.0) && (czm_normal3D[1][0] == 0.0) && (czm_normal3D[2][0] == 0.0) &&     (czm_normal3D[0][1] == 0.0) && (czm_normal3D[1][1] == 1.0) && (czm_normal3D[2][1] == 0.0) &&     (czm_normal3D[0][2] == 0.0) && (czm_normal3D[1][2] == 0.0) && (czm_normal3D[2][2] == 1.0)));
        }
      `;
      const m = new Matrix4(
        1.0,
        0.0,
        0.0,
        7.0,
        0.0,
        1.0,
        0.0,
        8.0,
        0.0,
        0.0,
        1.0,
        9.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_inverseNormal3D", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_inverseNormal3D[0][0] ==  0.0) && (czm_inverseNormal3D[1][0] == 1.0) && (czm_inverseNormal3D[2][0] == 0.0) &&     (czm_inverseNormal3D[0][1] == -1.0) && (czm_inverseNormal3D[1][1] == 0.0) && (czm_inverseNormal3D[2][1] == 0.0) &&     (czm_inverseNormal3D[0][2] ==  0.0) && (czm_inverseNormal3D[1][2] == 0.0) && (czm_inverseNormal3D[2][2] == 1.0)));
        }
      `;
      const m = new Matrix4(
        0.0,
        -1.0,
        0.0,
        7.0,
        1.0,
        0.0,
        0.0,
        8.0,
        0.0,
        0.0,
        1.0,
        9.0,
        0.0,
        0.0,
        0.0,
        1.0,
      );
      await expectUniforms({
        context: context,
        fragmentShader: fs,
        modelMatrix: m,
      });
    });

    it("has czm_encodedCameraPositionMCHigh and czm_encodedCameraPositionMCLow", async function () {
      const us = context.uniformState;
      us.update(
        createFrameState(
          context,
          createMockCamera(
            undefined,
            undefined,
            undefined,
            new Cartesian3(-1000.0, 0.0, 100000.0),
          ),
        ),
      );

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b = all(czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow == vec3f(-1000.0, 0.0, 100000.0));
          return vec4f(f32(b));
        }
      `;

      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_entireFrustum", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_entireFrustum.x == 1.0) && (czm_entireFrustum.y == 1000.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_frustumPlanes", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_frustumPlanes == vec4f(2.0, -2.0, -1.0, 1.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sunPositionWC", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_sunPositionWC != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sunPositionColumbusView", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_sunPositionColumbusView != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sunDirectionEC", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_sunDirectionEC != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sunDirectionWC", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_sunDirectionWC != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_moonDirectionEC", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_moonDirectionEC != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_viewerPositionWC", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_viewerPositionWC == vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_frameNumber", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_frameNumber != 0.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_morphTime", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_morphTime == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_temeToPseudoFixed", async function () {
      const us = context.uniformState;
      us.update(createFrameState(context, createMockCamera()));

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32((czm_temeToPseudoFixed[0][0] != 0.0) && (czm_temeToPseudoFixed[1][0] != 0.0) && (czm_temeToPseudoFixed[2][0] == 0.0) &&     (czm_temeToPseudoFixed[0][1] != 0.0) && (czm_temeToPseudoFixed[1][1] != 0.0) && (czm_temeToPseudoFixed[2][1] == 0.0) &&     (czm_temeToPseudoFixed[0][2] == 0.0) && (czm_temeToPseudoFixed[1][2] == 0.0) && (czm_temeToPseudoFixed[2][2] == 1.0)));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_fogDensity", async function () {
      const frameState = createFrameState(
        context,
        createMockCamera(
          undefined,
          undefined,
          undefined,
          // Provide position and direction because the default position of (0, 0, 0)
          // will lead to a divide by zero when updating fog below.
          new Cartesian3(1.0, 0.0, 0.0),
          new Cartesian3(0.0, 1.0, 0.0),
        ),
      );
      const fog = new Fog();
      fog.density = 0.1;
      fog.update(frameState);

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_fogDensity != 0.0));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_fogMinimumBrightness", async function () {
      const frameState = createFrameState(
        context,
        createMockCamera(
          undefined,
          undefined,
          undefined,
          // Provide position and direction because the default position of (0, 0, 0)
          // will lead to a divide by zero when updating fog below
          new Cartesian3(1.0, 0.0, 0.0),
          new Cartesian3(0.0, 1.0, 0.0),
        ),
      );
      const fog = new Fog();
      fog.minimumBrightness = 0.25;
      fog.update(frameState);

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_fogMinimumBrightness == 0.25));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereHsbShift", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.hueShift = 1.0;
      atmosphere.saturationShift = 2.0;
      atmosphere.brightnessShift = 3.0;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_atmosphereHsbShift == vec3f(1.0, 2.0, 3.0))));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereLightIntensity", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.lightIntensity = 2.0;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_atmosphereLightIntensity == 2.0));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereRayleighCoefficient", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.rayleighCoefficient = new Cartesian3(1.0, 2.0, 3.0);

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_atmosphereRayleighCoefficient == vec3f(1.0, 2.0, 3.0))));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereRayleighScaleHeight", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.rayleighScaleHeight = 100.0;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_atmosphereRayleighScaleHeight == 100.0));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereMieCoefficient", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.mieCoefficient = new Cartesian3(1.0, 2.0, 3.0);

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_atmosphereMieCoefficient == vec3f(1.0, 2.0, 3.0))));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereMieScaleHeight", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.mieScaleHeight = 100.0;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_atmosphereMieScaleHeight == 100.0));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereMieAnisotropy", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      atmosphere.mieAnisotropy = 100.0;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_atmosphereMieAnisotropy == 100.0));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    it("has czm_atmosphereDynamicLighting", async function () {
      const frameState = createFrameState(context, createMockCamera());
      const atmosphere = frameState.atmosphere;
      const enumValue = DynamicAtmosphereLightingType.SCENE_LIGHT;
      atmosphere.dynamicLighting = enumValue;

      const us = context.uniformState;
      us.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_atmosphereDynamicLighting == f32(${enumValue})));
        }
      `;
      await expectUniforms({
        context,
        fragmentShader: fs,
      });
    });

    // Converts a Pass name to its GLSL constant, e.g. CESIUM_3D_TILE_EDGES to czm_passCesium3DTileEdges
    function getPassConstantName(passName) {
      const words = passName.split("_").map(function (word) {
        // Keep words starting with a digit, like 3D, as-is
        if (/^\d/.test(word)) {
          return word;
        }
        return word.charAt(0) + word.slice(1).toLowerCase();
      });
      return `czm_pass${words.join("")}`;
    }

    const passNames = Object.keys(Pass).filter(function (passName) {
      return passName !== "NUMBER_OF_PASSES";
    });

    passNames.forEach(function (passName) {
      const constantName = getPassConstantName(passName);
      shaderConstants[constantName] = Pass[passName];
      it(`has czm_pass and ${constantName}`, async function () {
        context.uniformState.updatePass(Pass[passName]);

        const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_pass == ${constantName}));
        }
      `;
        await expectUniforms({
          context: context,
          fragmentShader: fs,
        });
      });
    });

    it("has a Pass for every czm_pass constant", function () {
      const passConstantNames = passNames.map(getPassConstantName);
      for (const builtinName of Object.keys(CzmBuiltins)) {
        if (builtinName.startsWith("czm_pass")) {
          expect(passConstantNames).toContain(builtinName);
        }
      }
    });

    it("has czm_sceneMode", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_sceneMode == 3.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sceneMode2D", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_sceneMode2D == 2.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sceneModeColumbusView", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_sceneModeColumbusView == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sceneMode3D", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_sceneMode3D == 3.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_sceneModeMorphing", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_sceneModeMorphing == 0.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_eyeHeight", async function () {
      const frameState = createFrameState(context, createMockCamera());
      context.uniformState.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_eyeHeight == 10.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_eyeHeight2D == 0,0 in Scene3D", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_eyeHeight2D.x == 0.0), f32(czm_eyeHeight2D.y == 0.0), 1.0, 1.0);
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_eyeHeight2D in Scene2D", async function () {
      const us = context.uniformState;
      const camera = createCamera();
      const frustum = new OrthographicOffCenterFrustum();
      frustum.near = 1.0;
      frustum.far = 2.0;
      frustum.left = -2.0;
      frustum.right = 2.0;
      frustum.top = 1.0;
      frustum.bottom = -1.0;
      camera.frustum = frustum;
      const frameState = createFrameState(context, camera);
      frameState.mode = SceneMode.SCENE2D;

      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_eyeHeight2D.x == 2.0), f32(czm_eyeHeight2D.y == 4.0), 1.0, 1.0);
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_splitPosition", async function () {
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_splitPosition == 0.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_backgroundColor", async function () {
      const frameState = createFrameState(context, createMockCamera());
      frameState.backgroundColor = new Color(0.0, 0.25, 0.75, 1.0);
      context.uniformState.update(frameState);

      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_backgroundColor.r == 0.0), f32(czm_backgroundColor.g == 0.25), f32(czm_backgroundColor.b == 0.75), f32(czm_backgroundColor.a == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_minimumDisableDepthTestDistance", async function () {
      const frameState = createFrameState(context, createMockCamera());
      context.uniformState.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_minimumDisableDepthTestDistance == 0.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_orthographicIn3D", async function () {
      const frameState = createFrameState(context, createMockCamera());
      context.uniformState.update(frameState);
      let fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_orthographicIn3D == 0.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });

      const frustum = new OrthographicFrustum();
      frustum.aspectRatio = 1.0;
      frustum.width = 1.0;
      frameState.camera.frustum = frustum;
      context.uniformState.update(frameState);
      fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_orthographicIn3D == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_gamma", async function () {
      context.uniformState.gamma = 1.0;
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(czm_gamma == 1.0));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_lightDirectionEC", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      frameState.light = new DirectionalLight({
        direction: new Cartesian3(0.0, 0.0, 1.0),
      });
      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_lightDirectionEC != vec3f(0.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_lightDirectionWC", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      frameState.light = new DirectionalLight({
        direction: new Cartesian3(0.0, 0.0, 1.0),
      });
      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_lightDirectionWC == vec3f(0.0, 0.0, -1.0))));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_lightColor", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      frameState.light = new DirectionalLight({
        direction: new Cartesian3(0.0, 0.0, 1.0),
        color: new Color(0.25, 0.5, 1.0),
        intensity: 2.0,
      });
      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = czm_lightColor.x == 0.25;
          let b1 = czm_lightColor.y == 0.5;
          let b2 = czm_lightColor.z == 1.0;
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_lightColorHdr", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      frameState.light = new DirectionalLight({
        direction: new Cartesian3(0.0, 0.0, 1.0),
        color: new Color(0.25, 0.5, 1.0),
        intensity: 2.0,
      });
      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = czm_lightColorHdr.x == 0.5;
          let b1 = czm_lightColorHdr.y == 1.0;
          let b2 = czm_lightColorHdr.z == 2.0;
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_eyeEllipsoidNormalEC", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.1, 1.1, 1.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      uniformState.update(frameState);
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_eyeEllipsoidNormalEC != vec3f(0.0))));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_eyeEllipsoidCurvature", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 1.0, 1.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      uniformState.update(frameState);
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_eyeEllipsoidCurvature == vec2f(1.0))));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_eyeCartographic", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      uniformState.update(frameState);
      // The mock camera reports a cartographic position of (0, 0, 10).
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(all(czm_eyeCartographic == vec3f(0.0, 0.0, 10.0))));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_eyeToEnu", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 1.0, 1.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      uniformState.update(frameState);
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_eyeToEnu[0] != vec3f()) || any(czm_eyeToEnu[1] != vec3f()) || any(czm_eyeToEnu[2] != vec3f())));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_modelToEnu", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 1.0, 1.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      uniformState.update(frameState);
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_modelToEnu[0] != vec4f()) || any(czm_modelToEnu[1] != vec4f()) || any(czm_modelToEnu[2] != vec4f()) || any(czm_modelToEnu[3] != vec4f())));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_enuToModel", async function () {
      const { uniformState } = context;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 1.0, 1.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      uniformState.update(frameState);
      const fragmentShader = `
        @fragment fn main() -> @location(0) vec4f {
          return vec4f(f32(any(czm_enuToModel[0] != vec4f()) || any(czm_enuToModel[1] != vec4f()) || any(czm_enuToModel[2] != vec4f()) || any(czm_enuToModel[3] != vec4f())));
        }
      `;
      await expectUniforms({ context, fragmentShader });
    });

    it("has czm_ellipsoidRadii", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 2.0, 3.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      us.update(frameState);
      const fs = `
        @fragment fn main() -> @location(0) vec4f {
          let b0 = czm_ellipsoidRadii.x == 1.0;
          let b1 = czm_ellipsoidRadii.y == 2.0;
          let b2 = czm_ellipsoidRadii.z == 3.0;
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });

    it("has czm_ellipsoidInverseRadii", async function () {
      const us = context.uniformState;
      const frameState = createFrameState(context, createMockCamera());
      const ellipsoid = new Ellipsoid(1.0, 1.0 / 2.0, 1.0 / 3.0);
      frameState.mapProjection = new GeographicProjection(ellipsoid);
      us.update(frameState);
      const fs = `
        fn roundNumber(number: f32) -> f32 { return floor(number + 0.5); }
        @fragment fn main() -> @location(0) vec4f {
          let b0 = roundNumber(czm_ellipsoidInverseRadii.x) == 1.0;
          let b1 = roundNumber(czm_ellipsoidInverseRadii.y) == 2.0;
          let b2 = roundNumber(czm_ellipsoidInverseRadii.z) == 3.0;
          return vec4f(f32(b0 && b1 && b2));
        }
      `;
      await expectUniforms({
        context: context,
        fragmentShader: fs,
      });
    });
  },
  "WebGPU",
);
