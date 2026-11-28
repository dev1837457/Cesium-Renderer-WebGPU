fn intersectClippingPlanes(ray: Ray, intersections: ptr<function, Intersections>) {
  let back = vec4f(-ray.direction, -VOXEL_INFINITY);
  let far = vec4f(ray.direction, VOXEL_INFINITY);
  var entry = select(back, far, CLIP_UNION);
  var exit = select(far, back, CLIP_UNION);
  for (var i = 0; i < CLIP_COUNT; i++) {
    let plane = loadVoxelPlane(clipPlanes, i);
    let distance = dot(ray.position, plane.xyz) + plane.w;
    let cosine = dot(ray.direction, plane.xyz);
    if (abs(cosine) < 0.000000001) {
      if (CLIP_UNION && distance < 0.0) {
        setShapeIntersection(intersections, CLIP_INDEX, RayShapeIntersection(back, far));
        return;
      }
      if (!CLIP_UNION && distance >= 0.0) {
        return;
      }
      continue;
    }
    let boundary = intersectPlane(ray, plane);
    if (cosine > 0.0) {
      let replace = select(boundary.w > entry.w, boundary.w <= entry.w, CLIP_UNION);
      entry = select(entry, boundary, replace);
    } else {
      let replace = select(boundary.w < exit.w, boundary.w >= exit.w, CLIP_UNION);
      exit = select(exit, boundary, replace);
    }
  }
  if (CLIP_UNION) {
    setShapeIntersection(intersections, CLIP_INDEX, RayShapeIntersection(back, exit));
    setShapeIntersection(intersections, CLIP_INDEX + 1, RayShapeIntersection(entry, far));
  } else if (entry.w < exit.w) {
    setShapeIntersection(intersections, CLIP_INDEX, RayShapeIntersection(entry, exit));
  }
}
