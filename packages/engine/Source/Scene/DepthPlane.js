import {
  BoundingSphere,
  Cartesian3,
  Cartesian4,
  Matrix4,
  ComponentDatatype,
  Ellipsoid,
  Geometry,
  GeometryAttribute,
  OrthographicFrustum,
  PrimitiveType,
  defined,
} from "@cesium/core";
import FeatureDetection from "../Core/FeatureDetection.js";
import BindGroupCache from "../Renderer/BindGroupCache.js";
import BufferUsage from "../Renderer/BufferUsage.js";
import DrawCommand from "../Renderer/DrawCommand.js";
import Pass from "../Renderer/Pass.js";
import RenderState from "../Renderer/RenderState.js";
import ShaderProgram from "../Renderer/ShaderProgram.js";
import VertexArray from "../Renderer/VertexArray.js";
import depthPlaneShader from "../Shaders/WebGPU/DepthPlane.js";
import SceneMode from "./SceneMode.js";

/**
 * @private
 */
function DepthPlane(depthPlaneEllipsoidOffset) {
  this._rs = undefined;
  this._sp = undefined;
  this._va = undefined;
  this._command = undefined;
  this._mode = undefined;
  this._useLogDepth = false;
  this._ellipsoidOffset = depthPlaneEllipsoidOffset ?? 0;
  this._sourceRadii = undefined;
  this._ellipsoid = undefined;
  this._quadReference = undefined;
  this._quadUp = undefined;
}

const depthQuadScratch = FeatureDetection.supportsTypedArrays()
  ? new Float32Array(12)
  : [];
const scratchCartesian1 = new Cartesian3();
const scratchCartesian2 = new Cartesian3();
const scratchCartesian3 = new Cartesian3();
const scratchCartesian4 = new Cartesian3();
const scratchCartesian5 = new Cartesian3();

function computeDepthQuad(ellipsoid, reference, up) {
  const radii = ellipsoid.radii;
  let center, eastOffset, northOffset;

  if (defined(up)) {
    center = Cartesian3.ZERO;
    eastOffset = reference;
    northOffset = up;
  } else {
    // Find the corresponding position in the scaled space of the ellipsoid.
    const q = Cartesian3.multiplyComponents(
      ellipsoid.oneOverRadii,
      reference,
      scratchCartesian1,
    );

    const qUnit = Cartesian3.normalize(q, scratchCartesian2);

    // Determine the east and north directions at q.
    const eUnit = Cartesian3.normalize(
      Cartesian3.cross(Cartesian3.UNIT_Z, q, scratchCartesian3),
      scratchCartesian3,
    );
    const nUnit = Cartesian3.normalize(
      Cartesian3.cross(qUnit, eUnit, scratchCartesian4),
      scratchCartesian4,
    );

    const qMagnitude = Cartesian3.magnitude(q);

    // Determine the radius of the 'limb' of the ellipsoid.
    const wMagnitude = Math.sqrt(qMagnitude * qMagnitude - 1.0);

    // Compute the center and offsets.
    center = Cartesian3.multiplyByScalar(
      qUnit,
      1.0 / qMagnitude,
      scratchCartesian1,
    );
    const scalar = wMagnitude / qMagnitude;
    eastOffset = Cartesian3.multiplyByScalar(eUnit, scalar, scratchCartesian2);
    northOffset = Cartesian3.multiplyByScalar(nUnit, scalar, scratchCartesian3);
  }

  // A conservative measure for the longitudes would be to use the min/max longitudes of the bounding frustum.
  const upperLeft = Cartesian3.add(center, northOffset, scratchCartesian5);
  Cartesian3.subtract(upperLeft, eastOffset, upperLeft);
  Cartesian3.multiplyComponents(radii, upperLeft, upperLeft);
  Cartesian3.pack(upperLeft, depthQuadScratch, 0);

  const lowerLeft = Cartesian3.subtract(center, northOffset, scratchCartesian5);
  Cartesian3.subtract(lowerLeft, eastOffset, lowerLeft);
  Cartesian3.multiplyComponents(radii, lowerLeft, lowerLeft);
  Cartesian3.pack(lowerLeft, depthQuadScratch, 3);

  const upperRight = Cartesian3.add(center, northOffset, scratchCartesian5);
  Cartesian3.add(upperRight, eastOffset, upperRight);
  Cartesian3.multiplyComponents(radii, upperRight, upperRight);
  Cartesian3.pack(upperRight, depthQuadScratch, 6);

  const lowerRight = Cartesian3.subtract(
    center,
    northOffset,
    scratchCartesian5,
  );
  Cartesian3.add(lowerRight, eastOffset, lowerRight);
  Cartesian3.multiplyComponents(radii, lowerRight, lowerRight);
  Cartesian3.pack(lowerRight, depthQuadScratch, 9);

  return depthQuadScratch;
}

const depthPlaneUniforms = new Float32Array(64);
const depthPlaneBindings = new BindGroupCache();

function bindDepthPlane(pipeline, command, context) {
  const { uniformState } = context;
  const values = depthPlaneUniforms;
  Matrix4.pack(uniformState.modelView, values, 0);
  Matrix4.pack(uniformState.projection, values, 16);
  Matrix4.pack(uniformState.inverseModelView, values, 32);
  Cartesian3.pack(command.owner._inverseRadii, values, 48);
  values[51] = uniformState.orthographicIn3D ? 1 : 0;
  Cartesian4.pack(uniformState.viewportCartesian4, values, 52);
  values[53] = context.drawingBufferHeight - values[53] - values[55];
  Cartesian4.pack(uniformState.frustumPlanes, values, 56);
  values[60] = uniformState.currentFrustum.x;
  values[61] = uniformState.farDepthFromNearPlusOne;
  values[62] = uniformState.oneOverLog2FarDepthFromNearPlusOne;
  values[63] = command.owner._useLogDepth ? 1 : 0;

  const buffer = context.allocateUniformBuffer(values);
  return [
    depthPlaneBindings.get(context.device, pipeline, command, [
      { binding: 0, resource: buffer },
    ]),
  ];
}

DepthPlane.prototype.update = function (frameState) {
  this._mode = frameState.mode;
  if (frameState.mode !== SceneMode.SCENE3D) {
    return;
  }

  const context = frameState.context;

  // Allow offsetting the ellipsoid radius to address rendering artifacts below ellipsoid zero elevation.
  const radii = frameState.mapProjection.ellipsoid.radii;
  const radiiChanged = !Cartesian3.equals(radii, this._sourceRadii);
  if (radiiChanged) {
    this._ellipsoid = new Ellipsoid(
      radii.x + this._ellipsoidOffset,
      radii.y + this._ellipsoidOffset,
      radii.z + this._ellipsoidOffset,
    );
    this._sourceRadii = Cartesian3.clone(radii, this._sourceRadii);
    this._inverseRadii = this._ellipsoid.oneOverRadii;
  }

  const ellipsoid = this._ellipsoid;
  this._useLogDepth = frameState.useLogDepth;

  if (!defined(this._command)) {
    this._rs = RenderState.fromCache({
      // Write depth, not color
      cull: {
        enabled: true,
      },
      depthTest: {
        enabled: true,
      },
      colorMask: {
        red: false,
        green: false,
        blue: false,
        alpha: false,
      },
    });

    this._command = new DrawCommand({
      renderState: this._rs,
      boundingVolume: new BoundingSphere(
        Cartesian3.ZERO,
        ellipsoid.maximumRadius,
      ),
      pass: Pass.OPAQUE,
      owner: this,
    });
  } else if (radiiChanged) {
    this._command.boundingVolume.radius = ellipsoid.maximumRadius;
  }

  if (!defined(this._sp)) {
    this._sp = ShaderProgram.fromCache({
      context,
      vertexShaderSource: depthPlaneShader,
      fragmentShaderSource: depthPlaneShader,
      vertexShaderEntryPoint: "vertex",
      fragmentShaderEntryPoint: "fragment",
      bindingKey: "depth-plane",
      getBindGroups: bindDepthPlane,
    });

    this._command.shaderProgram = this._sp;
  }

  const camera = frameState.camera;
  const orthographic = camera.frustum instanceof OrthographicFrustum;
  const reference = orthographic ? camera.rightWC : camera.positionWC;
  const up = orthographic ? camera.upWC : undefined;
  if (
    defined(this._va) &&
    !radiiChanged &&
    Cartesian3.equals(reference, this._quadReference) &&
    Cartesian3.equals(up, this._quadUp)
  ) {
    return;
  }

  // The perspective quad depends on the camera position alone. The
  // orthographic quad depends on the camera's right and up directions.
  const depthQuad = computeDepthQuad(ellipsoid, reference, up);

  // depth plane
  if (!defined(this._va)) {
    const geometry = new Geometry({
      attributes: {
        position: new GeometryAttribute({
          componentDatatype: ComponentDatatype.FLOAT,
          componentsPerAttribute: 3,
          values: depthQuad,
        }),
      },
      indices: [0, 1, 2, 2, 1, 3],
      primitiveType: PrimitiveType.TRIANGLES,
    });

    this._va = VertexArray.fromGeometry({
      context: context,
      geometry: geometry,
      attributeLocations: {
        position: 0,
      },
      bufferUsage: BufferUsage.DYNAMIC_DRAW,
    });

    this._command.vertexArray = this._va;
  } else {
    this._va.getAttribute(0).vertexBuffer.copyFromArrayView(depthQuad);
  }
  this._quadReference = Cartesian3.clone(reference, this._quadReference);
  this._quadUp = Cartesian3.clone(up, this._quadUp);
};

DepthPlane.prototype.execute = function (context, passState) {
  if (this._mode === SceneMode.SCENE3D) {
    this._command.execute(context, passState);
  }
};

DepthPlane.prototype.isDestroyed = function () {
  return false;
};

DepthPlane.prototype.destroy = function () {
  this._sp = this._sp && this._sp.destroy();
  this._va = this._va && this._va.destroy();
};
export default DepthPlane;
