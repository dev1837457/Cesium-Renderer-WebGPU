import { Color } from "@cesium/core";
import { PostProcessStage, PostProcessStageComposite } from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";

function constantColorShader(color) {
  return `@fragment fn main() -> @location(0) vec4f { return ${color}; }`;
}

const channelShader = `
  @group(0) @binding(0) var colorTexture: texture_2d<f32>;
  @fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let color = textureLoad(colorTexture, vec2i(position.xy), 0);
    return vec4f(color.r, 0.0, 1.0, 1.0);
  }
`;

describe(
  "Scene/PostProcessStageComposite",
  function () {
    let scene;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.postProcessStages.fxaa.enabled = false;
    });

    afterAll(function () {
      scene.destroyForSpecs();
    });

    afterEach(function () {
      scene.postProcessStages.removeAll();
    });

    it("constructs", function () {
      const stage = new PostProcessStage({
        fragmentShader: `
          @group(0) @binding(0) var<uniform> color: vec4f;
          @fragment fn main() -> @location(0) vec4f { return color; }
        `,
        uniforms: { color: Color.clone(Color.RED) },
        uniformBinding: (uniforms) =>
          Color.pack(uniforms.color(), new Float32Array(4)),
      });
      const uniforms = {
        color: {
          get: function () {
            return stage.uniforms.color;
          },
          set: function (value) {
            stage.uniforms.color = value;
          },
        },
      };
      const inputPreviousStageTexture = false;
      const name = "kaleidoscope";

      const composite = new PostProcessStageComposite({
        stages: [stage],
        uniforms: uniforms,
        inputPreviousStageTexture: inputPreviousStageTexture,
        name: name,
      });
      expect(composite.ready).toEqual(false);
      expect(composite.name).toEqual(name);
      expect(composite.enabled).toEqual(true);
      expect(composite.uniforms).toEqual(uniforms);
      expect(composite.inputPreviousStageTexture).toEqual(
        inputPreviousStageTexture,
      );
      expect(composite.length).toEqual(1);
    });

    it("default constructs", function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0, 0.0, 0.0, 1.0)"),
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
      });
      expect(composite.ready).toEqual(false);
      expect(composite.name).toBeDefined();
      expect(composite.enabled).toEqual(true);
      expect(composite.uniforms).not.toBeDefined();
      expect(composite.inputPreviousStageTexture).toEqual(true);
      expect(composite.length).toEqual(2);
    });

    it("throws without stages", function () {
      expect(function () {
        return new PostProcessStageComposite();
      }).toThrowDeveloperError();
      expect(function () {
        return new PostProcessStageComposite({ stages: [] });
      }).toThrowDeveloperError();
    });

    it("gets stages", function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0, 0.0, 0.0, 1.0)"),
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
      });
      expect(composite.get(0)).toEqual(stage1);
      expect(composite.get(1)).toEqual(stage2);
    });

    it("throws when get index is invalid", function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0, 0.0, 0.0, 1.0)"),
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
      });
      expect(function () {
        return composite.get(-1);
      }).toThrowDeveloperError();
      expect(function () {
        return composite.get(composite.length + 1);
      }).toThrowDeveloperError();
    });

    it("renders with inputPreviousStageTexture is true", async function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: channelShader,
        textureBindings: ["colorTexture"],
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      scene.postProcessStages.add(composite);
      scene.renderForSpecs(); // update to ready;
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );
    });

    it("renders with inputPreviousStageTexture is false", async function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: channelShader,
        textureBindings: ["colorTexture"],
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
        inputPreviousStageTexture: false,
      });

      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      scene.postProcessStages.add(composite);
      scene.renderForSpecs(); // update to ready;
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("does not run a composite that requires an unavailable depth texture", async function () {
      spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
        false,
      );
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      const gray = 51;
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader(
            `vec4f(vec3f(${gray / 255}), 1.0)`,
          ),
        }),
      );
      scene.postProcessStages.add(
        new PostProcessStageComposite({
          stages: [
            new PostProcessStage({
              fragmentShader: `
                @group(0) @binding(0) var depthTexture: texture_depth_2d;
                @fragment fn main() -> @location(0) vec4f {
                  return vec4f(vec3f(textureLoad(depthTexture, vec2i(0), 0)), 1.0);
                }`,
              textureBindings: ["depthTexture"],
            }),
          ],
        }),
      );
      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [
        gray,
        gray,
        gray,
        255,
      ]);
    });

    it("destroys", function () {
      const stage1 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      const stage2 = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0, 0.0, 0.0, 1.0)"),
      });
      const composite = new PostProcessStageComposite({
        stages: [stage1, stage2],
      });
      expect(stage1.isDestroyed()).toEqual(false);
      expect(stage2.isDestroyed()).toEqual(false);
      expect(composite.isDestroyed()).toEqual(false);
      composite.destroy();
      expect(composite.isDestroyed()).toEqual(true);
      expect(stage1.isDestroyed()).toEqual(true);
      expect(stage2.isDestroyed()).toEqual(true);
    });
  },
  "WebGL",
);
