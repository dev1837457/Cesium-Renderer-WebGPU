import { Cartesian3 } from "@cesium/core";
import { LightingPipelineStage } from "../../../index.js";

describe("Scene/Model/LightingPipelineStage", function () {
  it("provides the current custom light color to the renderer", function () {
    const model = { lightColor: Cartesian3.UNIT_X };
    const uniformMap = {};
    LightingPipelineStage.process({ model, uniformMap });

    expect(uniformMap.model_lightColorHdr()).toBe(Cartesian3.UNIT_X);
    model.lightColor = Cartesian3.UNIT_Y;
    expect(uniformMap.model_lightColorHdr()).toBe(Cartesian3.UNIT_Y);
  });

  it("lets the renderer use the scene light when no custom color is set", function () {
    const uniformMap = {};
    LightingPipelineStage.process({ model: {}, uniformMap });

    expect(uniformMap.model_lightColorHdr).toBeUndefined();
  });
});
