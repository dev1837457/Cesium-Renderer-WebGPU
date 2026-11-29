import { Color } from "@cesium/core";
import {
  ColorBlendMode,
  ModelAlphaOptions,
  ModelColorPipelineStage,
  Pass,
  RenderState,
} from "../../../index.js";

describe(
  "Scene/Model/ModelColorPipelineStage",
  function () {
    function mockRenderResources(mockModel) {
      const defaultAlphaOptions = new ModelAlphaOptions();
      defaultAlphaOptions.pass = Pass.OPAQUE;
      return {
        uniformMap: {},
        model: mockModel,
        alphaOptions: defaultAlphaOptions,
        renderStateOptions: RenderState.getState(RenderState.fromCache()),
      };
    }
    it("configures the render resources for opaque color", function () {
      const mockModel = {
        color: Color.RED,
        colorBlendMode: ColorBlendMode.REPLACE,
        colorBlendAmount: 0.25,
      };

      const renderResources = mockRenderResources(mockModel);

      ModelColorPipelineStage.process(renderResources, mockModel);

      expect(renderResources.alphaOptions.pass).toBe(Pass.OPAQUE);

      const uniformMap = renderResources.uniformMap;
      expect(uniformMap.model_color()).toEqual(mockModel.color);
      expect(uniformMap.model_colorBlend()).toEqual(
        ColorBlendMode.getColorBlend(
          mockModel.colorBlendMode,
          mockModel.colorBlendAmount,
        ),
      );
    });

    it("configures the render resources for translucent color", function () {
      const mockModel = {
        color: Color.RED.withAlpha(0.2),
        colorBlendMode: ColorBlendMode.MIX,
        colorBlendAmount: 0.25,
      };

      const renderResources = mockRenderResources(mockModel);

      ModelColorPipelineStage.process(renderResources, mockModel);

      expect(renderResources.alphaOptions.pass).toBe(Pass.TRANSLUCENT);

      const uniformMap = renderResources.uniformMap;
      expect(uniformMap.model_color()).toEqual(mockModel.color);
      expect(uniformMap.model_colorBlend()).toEqual(
        ColorBlendMode.getColorBlend(
          mockModel.colorBlendMode,
          mockModel.colorBlendAmount,
        ),
      );
    });

    it("configures the render state for transparent color", function () {
      const mockModel = {
        color: Color.RED.withAlpha(0.0),
        colorBlendMode: ColorBlendMode.MIX,
        colorBlendAmount: 0.25,
        hasSilhouette: function () {
          return false;
        },
      };

      const renderResources = mockRenderResources(mockModel);

      ModelColorPipelineStage.process(renderResources, mockModel);

      const renderStateOptions = renderResources.renderStateOptions;
      expect(renderStateOptions.colorMask).toEqual({
        red: false,
        green: false,
        blue: false,
        alpha: false,
      });
    });
  },
  "WebGL",
);
