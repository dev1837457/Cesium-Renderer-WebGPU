import {
  PostProcessStage,
  PostProcessStageCollection,
  Tonemapper,
} from "../../index.js";

import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";
import ViewportPrimitive from "../../../../Specs/ViewportPrimitive.js";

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
  "Scene/PostProcessStageCollection",
  function () {
    let scene;

    beforeAll(async function () {
      scene = await createWebGPUScene();
      scene.postProcessStages.fxaa.enabled = false;
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    afterEach(function () {
      if (scene === undefined) {
        return;
      }
      scene.postProcessStages.removeAll();
      scene.postProcessStages.fxaa.enabled = false;
      scene.postProcessStages.bloom.enabled = false;
      scene.postProcessStages.ambientOcclusion.enabled = false;
      scene.highDynamicRange = false;
      scene.primitives.removeAll();
    });

    it("constructs", function () {
      const stages = new PostProcessStageCollection();
      expect(stages.ready).toEqual(false);
      expect(stages.fxaa).toBeDefined();
      expect(stages.ambientOcclusion).toBeDefined();
      expect(stages.bloom).toBeDefined();
      expect(stages.length).toEqual(0);
      expect(stages.outputTexture).not.toBeDefined();
    });

    it("adds stages", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      expect(scene.postProcessStages.length).toEqual(1);

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 0, 255],
      );

      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );
      expect(scene.postProcessStages.length).toEqual(2);

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );
    });

    it("throws when adding the same stage", function () {
      const stage = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
      });
      expect(function () {
        scene.postProcessStages.add(stage);
        scene.postProcessStages.add(stage);
      }).toThrowDeveloperError();
    });

    it("removes a single stage", async function () {
      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 0, 255],
      );

      scene.postProcessStages.remove(stage1);
      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("removes stages", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      const stage2 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );
      expect(scene.postProcessStages.length).toEqual(2);

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );

      scene.postProcessStages.remove(stage1);
      expect(scene.postProcessStages.length).toEqual(1);
      expect(scene.postProcessStages.contains(stage1)).toEqual(false);
      expect(scene.postProcessStages.contains(stage2)).toEqual(true);
      expect(stage1.isDestroyed()).toEqual(true);

      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);

      scene.postProcessStages.remove(stage2);
      expect(scene.postProcessStages.length).toEqual(0);
      expect(scene.postProcessStages.contains(stage2)).toEqual(false);
      expect(stage2.isDestroyed()).toEqual(true);

      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      expect(scene.postProcessStages.remove(stage1)).toEqual(false);
    });

    it("gets stages at index", function () {
      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      const stage2 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );
      expect(scene.postProcessStages.length).toEqual(2);

      expect(scene.postProcessStages.get(0)).toEqual(stage1);
      expect(scene.postProcessStages.get(1)).toEqual(stage2);
      expect(scene.postProcessStages.remove(stage1)).toEqual(true);
      expect(scene.postProcessStages.get(0)).toEqual(stage2);
    });

    it("throws when get index is invalid", function () {
      expect(function () {
        return scene.postProcessStages.get(0);
      }).toThrowDeveloperError();

      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      expect(function () {
        return scene.postProcessStages.get(-1);
      }).toThrowDeveloperError();
      expect(function () {
        return scene.postProcessStages.get(1);
      }).toThrowDeveloperError();
    });

    it("removes all", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      const stage2 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );
      expect(scene.postProcessStages.length).toEqual(2);

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );

      scene.postProcessStages.removeAll();
      expect(scene.postProcessStages.length).toEqual(0);
      expect(scene.postProcessStages.contains(stage1)).toEqual(false);
      expect(scene.postProcessStages.contains(stage2)).toEqual(false);
      expect(stage1.isDestroyed()).toEqual(true);
      expect(stage2.isDestroyed()).toEqual(true);

      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      expect(scene.postProcessStages.remove(stage1)).toEqual(false);
    });

    it("gets by stage name", function () {
      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      const stage2 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );

      expect(scene.postProcessStages.getStageByName(stage1.name)).toEqual(
        stage1,
      );
      expect(scene.postProcessStages.getStageByName(stage2.name)).toEqual(
        stage2,
      );
      expect(
        scene.postProcessStages.getStageByName("invalid"),
      ).not.toBeDefined();
    });

    it("gets the output texture by stage name", function () {
      const stage1 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      const stage2 = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: channelShader,
          textureBindings: ["colorTexture"],
        }),
      );
      scene.postProcessStages.fxaa.enabled = true;

      scene.renderForSpecs();

      expect(
        scene.postProcessStages.getOutputTexture(stage1.name),
      ).toBeDefined();
      expect(
        scene.postProcessStages.getOutputTexture(stage2.name),
      ).toBeDefined();
      expect(
        scene.postProcessStages.getOutputTexture(
          scene.postProcessStages.fxaa.name,
        ),
      ).toBeDefined();
      expect(
        scene.postProcessStages.getOutputTexture(
          scene.postProcessStages.fxaa.name,
        ),
      ).toEqual(scene.postProcessStages.getOutputTexture(stage1.name));

      scene.postProcessStages.remove(stage1);
      expect(
        scene.postProcessStages.getOutputTexture(stage1.name),
      ).not.toBeDefined();
    });

    it("shows correct output when single stage is enabled then disabled", async function () {
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 0.0, 1.0, 1.0)"),
        }),
      );
      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );

      stage.enabled = false;

      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
    });

    it("shows correct output when single stage is disabled then enabled", async function () {
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 0.0, 1.0, 1.0)"),
        }),
      );
      stage.enabled = false;

      scene.renderForSpecs();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);

      stage.enabled = true;

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );
    });

    it("shows correct output when additional stage is enabled then disabled", async function () {
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 0.0, 1.0, 1.0)"),
        }),
      );
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(0.0, 1.0, 1.0, 1.0)"),
        }),
      );

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [0, 255, 255, 255],
      );

      stage.enabled = false;

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );
    });

    it("shows correct output when additional stage is disabled then enabled", async function () {
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 0.0, 1.0, 1.0)"),
        }),
      );
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(0.0, 1.0, 1.0, 1.0)"),
        }),
      );
      stage.enabled = false;

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 0, 255, 255],
      );

      stage.enabled = true;

      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [0, 255, 255, 255],
      );
    });

    describe("HDR tonemapping", () => {
      const grey = [0.5, 0.5, 0.5, 1.0];
      const white = [4.0, 4.0, 4.0, 1.0];
      const red = [4.0, 0.0, 0.0, 1.0];
      const green = [0.0, 4.0, 0.0, 1.0];
      const blue = [0.0, 0.0, 4.0, 1.0];

      /**
       * @param {Tonemapper} tonemapper
       * @param {number[]} inputFragColor rgba in float values to use in fragment shader
       * @param {number[]} expectedColor rgba in rgb 0-255 to use for expected rendered colors
       */
      async function validateTonemapper(
        tonemapper,
        inputFragColor,
        expectedColor,
      ) {
        expect(scene.highDynamicRangeSupported).toBeTrue();
        scene.postProcessStages.tonemapper = tonemapper;

        const expectedSdr = inputFragColor.map((value) =>
          Math.floor(Math.min(Math.max(value * 255, 0), 255)),
        );
        const components = inputFragColor.map((value) => value.toFixed(3));
        const fragment = `
          @fragment fn main() -> @location(0) vec4f {
            return vec4f(${components.join(", ")});
          }`;
        scene.primitives.add(new ViewportPrimitive(fragment));

        expectWebGPUPixels(await readWebGPUScenePixels(scene), expectedSdr, 1);
        scene.highDynamicRange = true;
        expectWebGPUPixels(
          await readWebGPUScenePixels(scene),
          expectedColor,
          1,
        );
      }

      describe("Reinhard", () => {
        it("white", () => {
          return validateTonemapper(
            Tonemapper.REINHARD,
            white,
            [230, 230, 230, 255],
          );
        });
        it("grey", () => {
          return validateTonemapper(
            Tonemapper.REINHARD,
            grey,
            [155, 155, 155, 255],
          );
        });
        it("red", () => {
          return validateTonemapper(Tonemapper.REINHARD, red, [230, 0, 0, 255]);
        });
        it("green", () => {
          return validateTonemapper(
            Tonemapper.REINHARD,
            green,
            [0, 230, 0, 255],
          );
        });
        it("blue", () => {
          return validateTonemapper(
            Tonemapper.REINHARD,
            blue,
            [0, 0, 230, 255],
          );
        });
      });

      describe("Modified Reinhard", () => {
        it("white", () => {
          // With white mapped to 1.0, the bright input still maps to white.
          return validateTonemapper(
            Tonemapper.MODIFIED_REINHARD,
            white,
            [255, 255, 255, 255],
          );
        });
        it("grey", () => {
          return validateTonemapper(
            Tonemapper.MODIFIED_REINHARD,
            [0.5, 0.5, 0.5, 1.0],
            [186, 186, 186, 255],
          );
        });
        it("red", () => {
          return validateTonemapper(
            Tonemapper.MODIFIED_REINHARD,
            [0.5, 0.0, 0.0, 1.0],
            [186, 0, 0, 255],
          );
        });
        it("green", () => {
          return validateTonemapper(
            Tonemapper.MODIFIED_REINHARD,
            [0.0, 0.5, 0.0, 1.0],
            [0, 186, 0, 255],
          );
        });
        it("blue", () => {
          return validateTonemapper(
            Tonemapper.MODIFIED_REINHARD,
            [0.0, 0.0, 0.5, 1.0],
            [0, 0, 186, 255],
          );
        });
      });

      describe("Filmic", () => {
        it("white", () => {
          return validateTonemapper(
            Tonemapper.FILMIC,
            white,
            [236, 236, 236, 255],
          );
        });
        it("grey", () => {
          return validateTonemapper(
            Tonemapper.FILMIC,
            grey,
            [142, 142, 142, 255],
          );
        });
        it("red", () => {
          return validateTonemapper(Tonemapper.FILMIC, red, [236, 0, 0, 255]);
        });
        it("green", () => {
          return validateTonemapper(Tonemapper.FILMIC, green, [0, 236, 0, 255]);
        });
        it("blue", () => {
          return validateTonemapper(Tonemapper.FILMIC, blue, [0, 0, 236, 255]);
        });
      });

      describe("ACES", () => {
        it("white", () => {
          return validateTonemapper(
            Tonemapper.ACES,
            white,
            [245, 245, 245, 255],
          );
        });
        it("grey", () => {
          return validateTonemapper(
            Tonemapper.ACES,
            grey,
            [169, 169, 169, 255],
          );
        });
        it("red", () => {
          return validateTonemapper(Tonemapper.ACES, red, [245, 0, 0, 255]);
        });
        it("green", () => {
          return validateTonemapper(Tonemapper.ACES, green, [0, 245, 0, 255]);
        });
        it("blue", () => {
          return validateTonemapper(Tonemapper.ACES, blue, [0, 0, 245, 255]);
        });
      });

      describe("PBR Neutral", () => {
        it("white", () => {
          return validateTonemapper(
            Tonemapper.PBR_NEUTRAL,
            white,
            [253, 253, 253, 255],
          );
        });
        it("grey", () => {
          return validateTonemapper(
            Tonemapper.PBR_NEUTRAL,
            grey,
            [179, 179, 179, 255],
          );
        });
        it("red", () => {
          return validateTonemapper(
            Tonemapper.PBR_NEUTRAL,
            red,
            [253, 149, 149, 255],
          );
        });
        it("green", () => {
          return validateTonemapper(
            Tonemapper.PBR_NEUTRAL,
            green,
            [149, 253, 149, 255],
          );
        });
        it("blue", () => {
          return validateTonemapper(
            Tonemapper.PBR_NEUTRAL,
            blue,
            [149, 149, 253, 255],
          );
        });
      });
    });

    it("destroys", function () {
      const stages = new PostProcessStageCollection();
      const stage = stages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0)"),
        }),
      );
      expect(stages.isDestroyed()).toEqual(false);
      stages.destroy();
      expect(stages.isDestroyed()).toEqual(true);
      expect(stage.isDestroyed()).toEqual(true);
    });
  },
  "WebGL",
);
