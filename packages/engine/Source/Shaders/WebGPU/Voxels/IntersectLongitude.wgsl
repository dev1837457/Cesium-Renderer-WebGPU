fn transformNormalToEC(intersection: vec4f) -> vec4f {
  return vec4f(normalize((uniforms.normal * vec4f(intersection.xyz, 0.0)).xyz), intersection.w);
}

fn transformNormalsToEC(interval: RayShapeIntersection) -> RayShapeIntersection {
  return RayShapeIntersection(transformNormalToEC(interval.entry), transformNormalToEC(interval.exit));
}

fn intersectLongitude(ray: Ray, angle: f32, positiveNormal: bool) -> vec4f {
  let normal = vec2f(-sin(angle), cos(angle)) * select(-1.0, 1.0, positiveNormal);
  let speed = dot(ray.direction.xy, normal);
  let distance = -dot(ray.position.xy, normal);
  let time = select(distance / speed, NO_HIT, speed == 0.0);
  return vec4f(normal, 0.0, time);
}

fn intersectHalfSpace(ray: Ray, angle: f32, positiveNormal: bool) -> RayShapeIntersection {
  let boundary = intersectLongitude(ray, angle, positiveNormal);
  let far = vec4f(normalize(ray.direction), VOXEL_INFINITY);
  let front = (boundary.w > 0.0) == (dot(ray.position.xy, boundary.xy) > 0.0);
  if (front) {
    return RayShapeIntersection(-far, boundary);
  }
  return RayShapeIntersection(boundary, far);
}

fn intersectFlippedWedge(ray: Ray, angles: vec2f) -> array<RayShapeIntersection, 2> {
  return array<RayShapeIntersection, 2>(
    transformNormalsToEC(intersectHalfSpace(ray, angles.x, false)),
    transformNormalsToEC(intersectHalfSpace(ray, angles.y, true)),
  );
}

fn intersectHalfPlane(ray: Ray, angle: f32) -> array<RayShapeIntersection, 2> {
  let boundary = intersectLongitude(ray, angle, true);
  let inside = dot(ray.position.xy + boundary.w * ray.direction.xy, vec2f(boundary.y, -boundary.x)) > 0.0;
  let far = transformNormalToEC(vec4f(normalize(ray.direction), VOXEL_INFINITY));
  if (!inside) {
    return array<RayShapeIntersection, 2>(RayShapeIntersection(-far, far), missingIntersection());
  }
  let plane = transformNormalToEC(boundary);
  return array<RayShapeIntersection, 2>(
    RayShapeIntersection(-far, vec4f(-plane.xyz, plane.w)),
    RayShapeIntersection(plane, far),
  );
}

fn intersectRegularWedge(ray: Ray, angles: vec2f) -> RayShapeIntersection {
  let west = intersectLongitude(ray, angles.x, false);
  let east = intersectLongitude(ray, angles.y, true);
  let first = select(west, east, west.w > east.w);
  let last = select(east, west, west.w > east.w);
  let exits = (first.w >= 0.0) == (dot(ray.position.xy, first.xy) < 0.0);
  let enters = (last.w > 0.0) == (dot(ray.position.xy, last.xy) >= 0.0);
  let far = vec4f(normalize(ray.direction), VOXEL_INFINITY);
  if (exits && enters) {
    return transformNormalsToEC(RayShapeIntersection(first, last));
  }
  if (enters) {
    return transformNormalsToEC(RayShapeIntersection(-far, first));
  }
  if (exits) {
    return transformNormalsToEC(RayShapeIntersection(last, far));
  }
  return missingIntersection();
}

fn setAngularIntersections(
  ray: Ray, angles: vec2f, index: i32, angleKind: i32,
  intersections: ptr<function, Intersections>,
) {
  if (angleKind == 1) {
    setShapeIntersection(intersections, index, intersectRegularWedge(ray, angles));
  } else if (angleKind == 2) {
    let intervals = intersectFlippedWedge(ray, angles);
    setShapeIntersection(intersections, index, intervals[0]);
    setShapeIntersection(intersections, index + 1, intervals[1]);
  } else if (angleKind == 3) {
    let intervals = intersectHalfPlane(ray, angles.x);
    setShapeIntersection(intersections, index, intervals[0]);
    setShapeIntersection(intersections, index + 1, intervals[1]);
  }
}
