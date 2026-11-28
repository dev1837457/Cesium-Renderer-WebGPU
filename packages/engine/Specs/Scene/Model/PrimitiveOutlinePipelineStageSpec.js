import { Color, ComponentDatatype, combine } from "@cesium/core";
import {
  GltfLoader,
  PrimitiveOutlinePipelineStage,
  ShaderBuilder,
  _shadersPrimitiveOutlineStageVS,
  _shadersPrimitiveOutlineStageFS,
  Resource,
  ResourceCache,
} from "../../../index.js";
import createCanvas from "../../../../../Specs/createCanvas.js";
import { createWebGPUScene } from "../../../../../Specs/createScene.js";
import { readWebGPUScenePixels } from "../../../../../Specs/webgpu.js";
import loadAndZoomToModelAsync from "./loadAndZoomToModelAsync.js";
import ShaderBuilderTester from "../../../../../Specs/ShaderBuilderTester.js";
import waitForLoaderProcess from "../../../../../Specs/waitForLoaderProcess.js";

describe(
  "Scene/Model/PrimitiveOutlinePipelineStage",
  function () {
    const boxWithPrimitiveOutline =
      "./Data/Models/glTF-2.0/BoxWithPrimitiveOutline/glTF/BoxWithPrimitiveOutline.gltf";

    let scene;
    const gltfLoaders = [];
    const resources = [];

    beforeAll(async function () {
      scene = await createWebGPUScene({ canvas: createCanvas(64, 64) });
    });

    afterAll(function () {
      scene?.destroyForSpecs();
    });

    function cleanup(resourcesArray) {
      for (let i = 0; i < resourcesArray.length; i++) {
        const resource = resourcesArray[i];
        if (!resource.isDestroyed()) {
          resource.destroy();
        }
      }
      resourcesArray.length = 0;
    }

    afterEach(function () {
      scene.primitives.removeAll();
      cleanup(resources);
      cleanup(gltfLoaders);
      ResourceCache.clearForSpecs();
    });

    function getOptions(gltfPath, options) {
      const resource = new Resource({
        url: gltfPath,
      });

      return combine(options, {
        gltfResource: resource,
        incrementallyLoadTextures: false, // Default to false if not supplied
      });
    }

    async function loadGltf(gltfPath, options) {
      const gltfLoader = new GltfLoader(getOptions(gltfPath, options));
      gltfLoaders.push(gltfLoader);
      await gltfLoader.load();
      await waitForLoaderProcess(gltfLoader, scene);
      return gltfLoader;
    }

    function mockRenderResources() {
      return {
        model: {
          outlineColor: Color.RED,
          showOutline: false,
        },
        shaderBuilder: new ShaderBuilder(),
        uniformMap: {},
        attributes: [],
        attributeIndex: 1,
      };
    }

    it("draws the outline color on the model edges", async function () {
      const model = await loadAndZoomToModelAsync(
        { gltf: boxWithPrimitiveOutline, outlineColor: Color.RED },
        scene,
      );
      const outlined = await readWebGPUScenePixels(scene);
      model.showOutline = false;
      const plain = await readWebGPUScenePixels(scene);

      let coloredEdges = 0;
      let unchangedFaces = 0;
      for (let offset = 0; offset < outlined.length; offset += 4) {
        if (
          outlined[offset] > plain[offset] &&
          outlined[offset + 1] < plain[offset + 1]
        ) {
          coloredEdges++;
        }
        if (
          plain[offset] > 0 &&
          plain[offset] === outlined[offset] &&
          plain[offset + 1] === outlined[offset + 1]
        ) {
          unchangedFaces++;
        }
      }
      expect(coloredEdges).toBeGreaterThan(0);
      expect(unchangedFaces).toBeGreaterThan(coloredEdges);
    });

    it("Processes model with CESIUM_primitive_outline extension", function () {
      return loadGltf(boxWithPrimitiveOutline).then(function (gltfLoader) {
        const components = gltfLoader.components;
        const [node] = components.nodes;
        const [primitive] = node.primitives;
        const frameState = scene.frameState;
        const renderResources = mockRenderResources();

        PrimitiveOutlinePipelineStage.process(
          renderResources,
          primitive,
          frameState,
        );

        const context = frameState.context;
        const outlineTexture = context.cache.modelOutliningCache.outlineTexture;

        const uniformMap = renderResources.uniformMap;
        expect(uniformMap.model_outlineTexture()).toBe(outlineTexture);
        expect(uniformMap.model_outlineColor()).toBe(Color.RED);
        expect(uniformMap.model_showOutline()).toBe(false);

        const shaderBuilder = renderResources.shaderBuilder;

        ShaderBuilderTester.expectHasVertexDefines(shaderBuilder, [
          "HAS_PRIMITIVE_OUTLINE",
        ]);
        ShaderBuilderTester.expectHasFragmentDefines(shaderBuilder, [
          "HAS_PRIMITIVE_OUTLINE",
        ]);
        ShaderBuilderTester.expectHasAttributes(shaderBuilder, undefined, [
          "in vec3 a_outlineCoordinates;",
        ]);
        ShaderBuilderTester.expectVertexVaryings(shaderBuilder, [
          "out vec3 v_outlineCoordinates;",
        ]);
        ShaderBuilderTester.expectFragmentVaryings(shaderBuilder, [
          "in vec3 v_outlineCoordinates;",
        ]);
        ShaderBuilderTester.expectHasVertexUniforms(shaderBuilder, []);
        ShaderBuilderTester.expectHasFragmentUniforms(shaderBuilder, [
          "uniform bool model_showOutline;",
          "uniform sampler2D model_outlineTexture;",
          "uniform vec4 model_outlineColor;",
        ]);
        ShaderBuilderTester.expectVertexLinesEqual(shaderBuilder, [
          _shadersPrimitiveOutlineStageVS,
        ]);
        ShaderBuilderTester.expectFragmentLinesEqual(shaderBuilder, [
          _shadersPrimitiveOutlineStageFS,
        ]);

        const attributes = renderResources.attributes;
        expect(attributes.length).toBe(1);
        const [outlineCoordinates] = attributes;

        expect(outlineCoordinates.index).toBe(1);
        expect(outlineCoordinates.vertexBuffer).toBe(
          primitive.outlineCoordinates.buffer,
        );
        expect(outlineCoordinates.componentsPerAttribute).toBe(3);
        expect(outlineCoordinates.componentDatatype).toBe(
          ComponentDatatype.FLOAT,
        );
        expect(outlineCoordinates.offsetInBytes).toBe(0);
        expect(outlineCoordinates.strideInBytes).not.toBeDefined();
        expect(outlineCoordinates.normalize).toBe(false);
      });
    });
  },
  "WebGL",
);
