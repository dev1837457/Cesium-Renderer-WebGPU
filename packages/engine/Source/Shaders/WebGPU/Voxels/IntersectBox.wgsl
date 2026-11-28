fn intersectShape(localRay: Ray, eyeRay: Ray, intersections: ptr<function, Intersections>) {
  setShapeIntersection(intersections, 0, intersectBoundPlanes(eyeRay, 6));
}

fn convertLocalToShapeSpaceDerivative(position: vec3f) -> mat3x3f {
  return mat3x3f(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0));
}

fn scaleShapeUvToShapeSpace(shapeUv: vec3f) -> vec3f {
  return shapeUv / shape.boxLocalToShapeUvScale;
}

fn convertEcToDeltaTile(positionEC: vec3f) -> vec3f {
  return shape.boxLocalToShapeUvScale * (shape.boxEcToXyz * positionEC) * exp2(f32(uniforms.cameraTileCoordinates.w));
}
