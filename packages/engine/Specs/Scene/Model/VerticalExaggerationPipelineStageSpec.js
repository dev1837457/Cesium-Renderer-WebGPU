import { Cartesian2 } from "@cesium/core";
import { VerticalExaggerationPipelineStage } from "../../../index.js";

describe("Scene/Model/VerticalExaggerationPipelineStage", function () {
  it("supplies the current vertical scale and reference height", function () {
    const frameState = {
      verticalExaggeration: 2.0,
      verticalExaggerationRelativeHeight: 100.0,
    };
    const uniformMap = {};
    VerticalExaggerationPipelineStage.process({ uniformMap }, {}, frameState);

    const exaggeration = uniformMap.u_verticalExaggerationAndRelativeHeight;
    expect(exaggeration()).toEqual(new Cartesian2(2.0, 100.0));
    frameState.verticalExaggeration = 3.0;
    frameState.verticalExaggerationRelativeHeight = 5.0;
    expect(exaggeration()).toEqual(new Cartesian2(3.0, 5.0));
  });
});
