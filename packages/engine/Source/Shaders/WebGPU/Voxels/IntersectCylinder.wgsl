fn intersectCylinder(ray: Ray, radius: f32, convex: bool) -> RayShapeIntersection {
  let position = ray.position.xy;
  let direction = ray.direction.xy;
  let a = dot(direction, direction);
  let b = dot(position, direction);
  let c = dot(position, position) - radius * radius;
  // Local ray directions retain world-space distance units. Scale the
  // parallelism threshold with the direction so large cylinders still intersect.
  if (a <= 0.000000000001 * dot(ray.direction, ray.direction)) {
    if (c > 0.0) {
      return missingIntersection();
    }
    let normal = normalize(ray.direction);
    return RayShapeIntersection(vec4f(normal, -VOXEL_INFINITY), vec4f(-normal, VOXEL_INFINITY));
  }
  let determinant = b * b - a * c;
  if (determinant < 0.0) {
    return missingIntersection();
  }
  let root = sqrt(determinant);
  let entry = (-b - root) / a;
  let exit = (-b + root) / a;
  let sign = select(-1.0, 1.0, convex);
  let entryNormal = vec3f((position + direction * entry) * sign, 0.0);
  let exitNormal = vec3f((position + direction * exit) * sign, 0.0);
  return transformNormalsToEC(RayShapeIntersection(vec4f(entryNormal, entry), vec4f(exitNormal, exit)));
}

fn intersectShape(local: Ray, eye: Ray, intersections: ptr<function, Intersections>) {
  let radii = shape.cylinderRenderRadiusMinMax;
  let outer = intersectIntersections(intersectCylinder(local, radii.y, true), intersectBoundPlanes(eye, 2));
  setShapeIntersection(intersections, 0, outer);
  if (outer.entry.w == NO_HIT) {
    return;
  }
  if (CYLINDER_RADIUS_FLAT) {
    let inner = intersectCylinder(local, radii.y, false);
    (*intersections).boundaries[1] = Boundary(inner.entry, false, true);
    (*intersections).boundaries[2] = Boundary(inner.exit, false, false);
    (*intersections).boundaries[3] = Boundary(outer.exit, true, false);
  } else if (CYLINDER_RADIUS_MIN >= 0) {
    setShapeIntersection(intersections, CYLINDER_RADIUS_MIN, intersectCylinder(local, radii.x, false));
  }
  let angles = shape.cylinderRenderAngleMinMax;
  setAngularIntersections(local, longitudeNormal(angles.x), longitudeNormal(angles.y), CYLINDER_ANGLE_INDEX, CYLINDER_ANGLE_KIND, intersections);
}

fn convertLocalToShapeSpaceDerivative(position: vec3f) -> mat3x3f {
  let radius = max(length(position.xy), 0.0000001);
  let radial = position.xy / radius;
  let tangent = vec2f(-radial.y, radial.x) / radius;
  return mat3x3f(vec3f(radial, 0.0), vec3f(tangent, 0.0), vec3f(0.0, 0.0, 1.0));
}

fn scaleShapeUvToShapeSpace(uv: vec3f) -> vec3f {
  return uv * vec3f(1.0, 6.28318530718, 1.0) / shape.cylinderLocalToShapeUvScale;
}

fn convertEcToDeltaTile(position: vec3f) -> vec3f {
  let rtu = shape.cylinderEcToRadialTangentUp * position;
  let camera = shape.cameraShapePosition;
  let angle = atan2(rtu.y, camera.x + rtu.x);
  let sinHalf = sin(angle * 0.5);
  let outputRadialAxis = vec2f(cos(angle), sin(angle));
  let radial = dot(rtu.xy, outputRadialAxis) - camera.x * 2.0 * sinHalf * sinHalf;
  var uvAngle = angle / 6.28318530718;
  if (CYLINDER_SHAPE_BOUNDS) {
    let cameraAngle = (camera.y + 3.14159265359) / 6.28318530718;
    uvAngle -= floor(fract(cameraAngle - shape.cylinderShapeUvAngleRangeOrigin) + uvAngle);
  }
  let local = vec3f(radial, uvAngle, rtu.z) * shape.cylinderLocalToShapeUvScale;
  return local * exp2(f32(uniforms.cameraTileCoordinates.w));
}
