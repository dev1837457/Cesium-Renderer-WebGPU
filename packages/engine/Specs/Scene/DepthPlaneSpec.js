import { Cartesian3 } from "@cesium/core";
import { DepthPlane } from "../../index.js";
import createCamera from "../../../../Specs/createCamera.js";
import createContext from "../../../../Specs/createContext.js";
import createFrameState from "../../../../Specs/createFrameState.js";

describe("Scene/DepthPlane", function () {
  let context;

  beforeAll(function () {
    context = createContext();
  });

  afterAll(function () {
    context.destroyForSpecs();
  });

  it("should use the default depthPlaneEllipsoidOffset", function () {
    const frameState = createFrameState(context, createCamera());

    const depthPlane = new DepthPlane();
    depthPlane.update(frameState);

    expect(depthPlane._command.boundingVolume.radius).toEqual(6378137);
  });

  it("should use a provided depthPlaneEllipsoidOffset", function () {
    const frameState = createFrameState(context, createCamera());

    const depthPlane = new DepthPlane(-8137);
    depthPlane.update(frameState);

    expect(depthPlane._command.boundingVolume.radius).toEqual(6370000);
  });

  it("uploads a perspective depth quad only when its position changes", function () {
    const camera = createCamera();
    camera.position = Cartesian3.fromDegrees(10, 20, 100000);
    const frameState = createFrameState(context, camera);
    const depthPlane = new DepthPlane();
    try {
      depthPlane.update(frameState);
      const buffer = depthPlane._va.getAttribute(0).vertexBuffer;
      const upload = spyOn(buffer, "copyFromArrayView").and.callThrough();

      camera.lookRight(0.01);
      depthPlane.update(frameState);
      expect(upload).not.toHaveBeenCalled();

      camera.moveForward(50);
      depthPlane.update(frameState);
      expect(upload).toHaveBeenCalledTimes(1);
    } finally {
      depthPlane.destroy();
    }
  });
});
