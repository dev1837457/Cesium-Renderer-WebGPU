import {
  BoundingRectangle,
  Color,
  HeadingPitchRange,
  Math as CesiumMath,
  PixelDatatype,
  PixelFormat,
} from "@cesium/core";
import {
  ContextLimits,
  PostProcessStage,
  PostProcessStageSampleMode,
} from "../../index.js";
import { createWebGPUScene } from "../../../../Specs/createScene.js";
import {
  expectWebGPUPixels,
  readWebGPUScenePixels,
} from "../../../../Specs/webgpu.js";
import postProcessSelection from "../../Source/Shaders/WebGPU/PostProcessSelection.js";
import pollToPromise from "../../../../Specs/pollToPromise.js";
import loadAndZoomToModelAsync from "./Model/loadAndZoomToModelAsync.js";

const textureUniformShader = `
  @group(0) @binding(0) var inputTexture: texture_2d<f32>;
  @group(0) @binding(1) var inputSampler: sampler;
  @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    return textureSample(inputTexture, inputSampler, uv);
  }
`;

const textureUniformBindings = [{ texture: "inputTexture", sampler: true }];

function constantColorShader(value) {
  return `@fragment fn main() -> @location(0) vec4f { return ${value}; }`;
}

function createSelectedStage() {
  const colorBindings = `
    @group(0) @binding(0) var colorTexture: texture_2d<f32>;
    @group(0) @binding(1) var colorSampler: sampler;
  `;
  return new PostProcessStage({
    textureBindings: [{ texture: "colorTexture", sampler: true }],
    fragmentShader: `
      ${colorBindings}
      @fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
        return vec4f(1.0, 0.0, 0.0, textureSample(colorTexture, colorSampler, uv).a);
      }
    `,
    selectedFragmentShader: `
      ${colorBindings}
      @group(0) @binding(2) var idTexture: texture_2d<f32>;
      @group(0) @binding(3) var selectedIds: texture_2d<f32>;
      ${postProcessSelection}
      @fragment fn main(
        @location(0) uv: vec2f,
        @builtin(position) position: vec4f,
      ) -> @location(0) vec4f {
        let color = textureSample(colorTexture, colorSampler, uv);
        if matchesSelectedId(vec2i(position.xy)) {
          return color;
        }
        return vec4f(1.0, 0.0, 0.0, color.a);
      }
    `,
  });
}

describe(
  "Scene/PostProcessStage",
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
      scene.postProcessStages.removeAll();
      scene.primitives.removeAll();
    });

    it("constructs", function () {
      const fragmentShader = `@group(0) @binding(0) var<uniform> color: vec4f;
        @fragment fn main() -> @location(0) vec4f { return color; }`;
      const uniforms = { color: Color.clone(Color.RED) };
      const textureScale = 0.5;
      const forcePowerOfTwo = true;
      const sampleMode = PostProcessStageSampleMode.LINEAR;
      const pixelFormat = PixelFormat.RGB;
      const pixelDatatype = PixelDatatype.UNSIGNED_INT;
      const clearColor = Color.clone(Color.BLUE);
      const scissorRectangle = new BoundingRectangle(0, 0, 5, 5);
      const name = "wonka vision";

      const stage = new PostProcessStage({
        fragmentShader: fragmentShader,
        uniforms: uniforms,
        textureScale: textureScale,
        forcePowerOfTwo: forcePowerOfTwo,
        sampleMode: sampleMode,
        pixelFormat: pixelFormat,
        pixelDatatype: pixelDatatype,
        clearColor: clearColor,
        scissorRectangle: scissorRectangle,
        name: name,
      });
      expect(stage.fragmentShader).toEqual(fragmentShader);
      expect(stage.uniforms.color).toBeDefined();
      expect(stage.textureScale).toEqual(textureScale);
      expect(stage.forcePowerOfTwo).toEqual(forcePowerOfTwo);
      expect(stage.sampleMode).toEqual(sampleMode);
      expect(stage.pixelFormat).toEqual(stage.pixelFormat);
      expect(stage.pixelDatatype).toEqual(pixelDatatype);
      expect(stage.clearColor).toEqual(clearColor);
      expect(stage.scissorRectangle).toEqual(scissorRectangle);
      expect(stage.name).toEqual(name);
      expect(stage.outputTexture).not.toBeDefined();
    });

    it("default constructs", function () {
      const fragmentShader = constantColorShader("vec4f(1.0)");

      const stage = new PostProcessStage({
        fragmentShader: fragmentShader,
      });
      expect(stage.fragmentShader).toEqual(fragmentShader);
      expect(stage.uniforms).not.toBeDefined();
      expect(stage.textureScale).toEqual(1.0);
      expect(stage.forcePowerOfTwo).toEqual(false);
      expect(stage.sampleMode).toEqual(PostProcessStageSampleMode.NEAREST);
      expect(stage.pixelFormat).toEqual(PixelFormat.RGBA);
      expect(stage.pixelDatatype).toEqual(PixelDatatype.UNSIGNED_BYTE);
      expect(stage.clearColor).toEqual(Color.BLACK);
      expect(stage.scissorRectangle).toEqual(new BoundingRectangle());
      expect(stage.name).toBeDefined();
      expect(stage.outputTexture).not.toBeDefined();
    });

    it("binds a custom uniform when a stage is created with default cache options", async function () {
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: `
          @group(0) @binding(0) var<uniform> tint: vec4f;
          @fragment fn main() -> @location(0) vec4f { return tint; }
        `,
          uniforms: { tint: Color.YELLOW },
          uniformBinding: (uniforms) =>
            Color.pack(uniforms.tint(), new Float32Array(4)),
        }),
      );
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        Color.YELLOW.toBytes(),
      );
      stage.uniforms.tint = Color.LIME;
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        Color.LIME.toBytes(),
      );
    });

    it("throws without fragment shader", function () {
      expect(function () {
        return new PostProcessStage();
      }).toThrowDeveloperError();
    });

    it("throws with invalid texture scale", function () {
      const fs = constantColorShader("vec4f(1.0)");
      expect(function () {
        return new PostProcessStage({
          fragmentShader: fs,
          textureScale: -1.0,
        });
      }).toThrowDeveloperError();
      expect(function () {
        return new PostProcessStage({
          fragmentShader: fs,
          textureScale: 2.0,
        });
      }).toThrowDeveloperError();
    });

    it("throws if pixel format is not a color format", function () {
      expect(function () {
        return new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0)"),
          pixelFormat: PixelFormat.DEPTH_STENCIL,
        });
      }).toThrowDeveloperError();
    });

    it("executes", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader("vec4f(1.0, 1.0, 0.0, 1.0)"),
        }),
      );
      scene.renderForSpecs();
      expectWebGPUPixels(
        await readWebGPUScenePixels(scene),
        [255, 255, 0, 255],
      );
    });

    it("can use a texture uniform", async function () {
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: textureUniformShader,
          textureBindings: textureUniformBindings,
          uniforms: { inputTexture: "./Data/Images/Green2x2.png" },
        }),
      );
      const waitForStage = () => {
        return pollToPromise(function () {
          scene.renderForSpecs();
          return stage.ready;
        });
      };
      await waitForStage();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 255, 0, 255]);
      stage.uniforms.inputTexture = "./Data/Images/Blue2x2.png";
      await waitForStage();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("can use an image uniform", async function () {
      const image = new Image();
      image.src = "./Data/Images/Blue2x2.png";
      await image.decode();
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 0, 255]);
      const stage = scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: textureUniformShader,
          textureBindings: textureUniformBindings,
          uniforms: { inputTexture: image },
        }),
      );
      await pollToPromise(function () {
        scene.renderForSpecs();
        return stage.ready;
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [0, 0, 255, 255]);
    });

    it("does not run a stage that requires depth textures when depth textures are not supported", async function () {
      spyOnProperty(scene.context, "depthTexture", "get").and.returnValue(
        false,
      );
      const gray = 51;
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: constantColorShader(
            `vec4f(vec3f(${gray / 255}), 1.0)`,
          ),
        }),
      );
      scene.postProcessStages.add(
        new PostProcessStage({
          fragmentShader: `
            @group(0) @binding(0) var depthTexture: texture_depth_2d;
            @fragment fn main() -> @location(0) vec4f {
              return vec4f(vec3f(textureLoad(depthTexture, vec2i(0), 0)), 1.0);
            }`,
          textureBindings: ["depthTexture"],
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

    it("per-feature post process stage", async function () {
      const offset = new HeadingPitchRange(0, -CesiumMath.PI_OVER_FOUR, 2);
      const model = await loadAndZoomToModelAsync(
        {
          url: "./Data/Models/glTF-2.0/BoxTextured/glTF/BoxTextured.gltf",
          offset: offset,
          incrementallyLoadTextures: false,
        },
        scene,
      );
      const stage = scene.postProcessStages.add(createSelectedStage());
      stage.selected = [];
      await pollToPromise(function () {
        scene.renderForSpecs();
        return stage.ready;
      });
      expectWebGPUPixels(await readWebGPUScenePixels(scene), [255, 0, 0, 255]);
      stage.selected = [model];
      expect(await readWebGPUScenePixels(scene)).not.toEqual(
        new Uint8Array([255, 0, 0, 255]),
      );
    });

    it("clamps the selected id texture to the maximum texture size", function () {
      const stage = scene.postProcessStages.add(createSelectedStage());

      const maximumTextureSize = ContextLimits.maximumTextureSize;
      ContextLimits._maximumTextureSize = 2;

      const pickId = { color: Color.fromBytes(1, 2, 3, 255) };
      stage.selected = [
        { pickId: pickId },
        { pickId: pickId },
        { pickId: pickId },
      ];

      spyOn(PostProcessStage, "_oneTimeWarning");

      return pollToPromise(function () {
        scene.renderForSpecs();
        return stage.ready;
      })
        .then(function () {
          expect(stage._selectedIdTexture.width).toEqual(2);
          expect(PostProcessStage._oneTimeWarning).toHaveBeenCalledWith(
            "postProcessStageSelectedTextureSize",
            "The number of selected feature ids (3) exceeds the maximum texture size (2). Features beyond the limit will not have the post-process effect applied.",
          );
        })
        .finally(function () {
          ContextLimits._maximumTextureSize = maximumTextureSize;
        });
    });

    it("destroys", function () {
      const stage = new PostProcessStage({
        fragmentShader: constantColorShader("vec4f(1.0)"),
      });
      expect(stage.isDestroyed()).toEqual(false);
      stage.destroy();
      expect(stage.isDestroyed()).toEqual(true);
    });
  },
  "WebGL",
);
