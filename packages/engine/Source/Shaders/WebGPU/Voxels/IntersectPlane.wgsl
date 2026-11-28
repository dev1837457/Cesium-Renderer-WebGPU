fn loadVoxelPlane(planes: texture_2d<f32>, index: i32) -> vec4f {
  let dimensions = vec2i(textureDimensions(planes));
  return textureLoad(planes, vec2i(index % dimensions.x, dimensions.y - 1 - index / dimensions.x), 0);
}

fn intersectPlane(ray: Ray, plane: vec4f) -> vec4f {
  let denominator = dot(ray.direction, plane.xyz);
  let distance = dot(ray.position, plane.xyz) + plane.w;
  return vec4f(plane.xyz, -distance / denominator);
}

fn intersectBoundPlanes(ray: Ray, count: i32) -> RayShapeIntersection {
  var entry = vec4f(ray.direction, -VOXEL_INFINITY);
  var exit = vec4f(-ray.direction, VOXEL_INFINITY);
  for (var i = 0; i < count; i++) {
    let plane = loadVoxelPlane(boundPlanes, i);
    let denominator = dot(ray.direction, plane.xyz);
    if (abs(denominator) < 0.000000001) {
      if (dot(ray.position, plane.xyz) + plane.w > 0.0) {
        return missingIntersection();
      }
      continue;
    }
    let boundary = intersectPlane(ray, plane);
    if (denominator < 0.0) {
      entry = intersectionMax(entry, boundary);
    } else if (boundary.w < exit.w) {
      exit = boundary;
    }
  }
  if (entry.w > exit.w) {
    return missingIntersection();
  }
  return RayShapeIntersection(entry, exit);
}

CLIPPING_PLANES_FUNCTION
