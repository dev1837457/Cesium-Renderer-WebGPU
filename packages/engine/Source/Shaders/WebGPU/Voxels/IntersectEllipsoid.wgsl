fn intersectZPlane(ray: Ray, normalZ: f32) -> RayShapeIntersection {
  let normal = vec3f(0.0, 0.0, normalZ);
  let side = ray.position.z * normalZ;
  let speed = ray.direction.z * normalZ;
  let far = vec4f(normalize(ray.direction), VOXEL_INFINITY);
  if (abs(speed) < 0.000000001) {
    if (side > 0.0) {
      return RayShapeIntersection(-far, far);
    }
    return missingIntersection();
  }
  let boundary = vec4f(normal, -side / speed);
  if (speed > 0.0) {
    return RayShapeIntersection(boundary, far);
  }
  return RayShapeIntersection(-far, boundary);
}

fn intersectHeight(ray: Ray, inverseRadii: vec3f, convex: bool) -> RayShapeIntersection {
  let position = ray.position * inverseRadii;
  let direction = ray.direction * inverseRadii;
  let a = dot(direction, direction);
  let b = dot(direction, position);
  let c = dot(position, position) - 1.0;
  let discriminant = b * b - a * c;
  if (discriminant < 0.0 || a == 0.0) {
    return missingIntersection();
  }
  let signB = select(1.0, -1.0, b < 0.0);
  let first = (-b - signB * sqrt(discriminant)) / a;
  let second = select(c / (a * first), first, first == 0.0);
  let minimum = min(first, second);
  let maximum = max(first, second);
  let orientation = select(-1.0, 1.0, convex);
  return transformNormalsToEC(RayShapeIntersection(
    vec4f(orientation * (position + direction * minimum), minimum),
    vec4f(orientation * (position + direction * maximum), maximum),
  ));
}

fn intersectDoubleEndedCone(ray: Ray, cosineSquared: f32) -> vec2f {
  let origin = ray.position;
  let direction = ray.direction;
  let sineSquared = 1.0 - cosineSquared;
  let aSin = direction.z * direction.z * sineSquared;
  let aCos = -dot(direction.xy, direction.xy) * cosineSquared;
  let bSin = direction.z * origin.z * sineSquared;
  let bCos = -dot(origin.xy, direction.xy) * cosineSquared;
  let cSin = origin.z * origin.z * sineSquared;
  let cCos = -dot(origin.xy, origin.xy) * cosineSquared;
  let a = aSin + aCos;
  let b = bSin + bCos;
  let c = cSin + cCos;
  let discriminant = 2.0 * bSin * bCos + bCos * bCos - aSin * cCos - aCos * cSin - aCos * cCos;
  if (discriminant < 0.0) {
    return vec2f(NO_HIT);
  }
  if (a == 0.0) {
    return select(vec2f(-0.5 * c / b, NO_HIT), vec2f(NO_HIT), b == 0.0);
  }
  let first = (-b - select(1.0, -1.0, b < 0.0) * sqrt(discriminant)) / a;
  let second = select(c / (a * first), first, first == 0.0);
  return vec2f(min(first, second), max(first, second));
}

fn getConeNormal(position: vec3f, convex: bool) -> vec3f {
  let radius = length(position.xy);
  let radial = -abs(position.z) * position.xy / max(radius, 0.000000001);
  return normalize(vec3f(radial, radius * select(1.0, -1.0, position.z < 0.0)) * select(1.0, -1.0, convex));
}

struct ConeIntersections {
  first: vec4f,
  second: vec4f,
  firstInShadow: bool,
  secondInShadow: bool,
}

fn getConeIntersections(ray: Ray, sine: f32, shift: f32, convex: bool) -> ConeIntersections {
  let shifted = Ray(ray.position + vec3f(0.0, 0.0, shift), ray.direction);
  let intersections = intersectDoubleEndedCone(shifted, sine * sine);
  let first = shifted.position + intersections.x * shifted.direction;
  let second = shifted.position + intersections.y * shifted.direction;
  return ConeIntersections(
    vec4f(getConeNormal(first, convex), intersections.x),
    vec4f(getConeNormal(second, convex), intersections.y),
    intersections.x == NO_HIT || sign(first.z) != sign(sine),
    intersections.y == NO_HIT || sign(second.z) != sign(sine),
  );
}

fn intersectRegularCone(ray: Ray, sine: f32, shift: f32) -> RayShapeIntersection {
  let intersection = getConeIntersections(ray, sine, shift, false);
  let far = vec4f(normalize(ray.direction), VOXEL_INFINITY);
  if (intersection.firstInShadow && intersection.secondInShadow) {
    return missingIntersection();
  }
  let entry = select(intersection.first, intersection.second, intersection.firstInShadow);
  let exit = select(intersection.second, intersection.first, intersection.secondInShadow);
  if (intersection.firstInShadow) {
    return RayShapeIntersection(entry, far);
  }
  if (intersection.secondInShadow) {
    return RayShapeIntersection(-far, exit);
  }
  return RayShapeIntersection(entry, exit);
}

fn intersectFlippedCone(ray: Ray, sine: f32, shift: f32) -> array<RayShapeIntersection, 2> {
  let intersection = getConeIntersections(ray, sine, shift, true);
  let far = vec4f(normalize(ray.direction), VOXEL_INFINITY);
  var first = RayShapeIntersection(-far, far);
  var second = missingIntersection();
  if (intersection.firstInShadow && !intersection.secondInShadow) {
    first.exit = intersection.second;
  } else if (intersection.secondInShadow && !intersection.firstInShadow) {
    first.entry = intersection.first;
  } else if (!intersection.firstInShadow && !intersection.secondInShadow) {
    first.exit = intersection.first;
    second = RayShapeIntersection(intersection.second, far);
  }
  return array<RayShapeIntersection, 2>(first, second);
}

fn coversForwardShell(cutout: RayShapeIntersection, outer: RayShapeIntersection) -> bool {
  // Leave coincident boundary hits to the normal intersection sort.
  return cutout.entry.w != NO_HIT && cutout.exit.w != NO_HIT &&
    cutout.entry.w < max(outer.entry.w, 0.0) && cutout.exit.w > outer.exit.w;
}

fn addEllipsoidCutout(
  intersections: ptr<function, Intersections>, index: i32,
  cutout: RayShapeIntersection, outer: RayShapeIntersection,
) -> bool {
  if (coversForwardShell(cutout, outer)) {
    return true;
  }
  setShapeIntersection(intersections, index, transformNormalsToEC(cutout));
  return false;
}

fn addLatitudeBounds(
  ray: Ray, sine: f32, shift: f32, planeNormal: f32, kind: i32, index: i32,
  intersections: ptr<function, Intersections>, outer: RayShapeIntersection,
) -> bool {
  if (kind == 1) {
    return addEllipsoidCutout(intersections, index, intersectRegularCone(ray, sine, shift), outer);
  }
  if (kind == 2) {
    return addEllipsoidCutout(intersections, index, intersectZPlane(ray, planeNormal), outer);
  }
  if (kind == 3) {
    let cones = intersectFlippedCone(ray, sine, shift);
    return addEllipsoidCutout(intersections, index, cones[0], outer) ||
      addEllipsoidCutout(intersections, index + 1, cones[1], outer);
  }
  return false;
}

fn intersectShape(ray: Ray, eye: Ray, intersections: ptr<function, Intersections>) {
  let outer = intersectHeight(ray, shape.outerInverseRadii, true);
  if (outer.entry.w == NO_HIT || outer.exit.w < 0.0) {
    return;
  }
  if (ELLIPSOID_LONGITUDE_KIND == 1) {
    let wedge = intersectRegularWedge(ray, shape.longitudeMinNormal, shape.longitudeMaxNormal);
    if (coversForwardShell(wedge, outer)) {
      return;
    }
    setShapeIntersection(intersections, ELLIPSOID_LONGITUDE_INDEX, wedge);
  } else if (ELLIPSOID_LONGITUDE_KIND == 2) {
    if (addEllipsoidCutout(intersections, ELLIPSOID_LONGITUDE_INDEX, intersectHalfSpace(ray, -shape.longitudeMinNormal), outer) ||
        addEllipsoidCutout(intersections, ELLIPSOID_LONGITUDE_INDEX + 1, intersectHalfSpace(ray, shape.longitudeMaxNormal), outer)) {
      return;
    }
  } else {
    setAngularIntersections(ray, shape.longitudeMinNormal, shape.longitudeMaxNormal, ELLIPSOID_LONGITUDE_INDEX, ELLIPSOID_LONGITUDE_KIND, intersections);
  }
  let latitude = shape.ellipsoidRenderLatitudeSinMinMax;
  let shift = shape.latitudeConeShifts;
  if (addLatitudeBounds(ray, latitude.x, shift.x, -1.0, ELLIPSOID_MIN_LATITUDE_KIND, ELLIPSOID_MIN_LATITUDE_INDEX, intersections, outer) ||
      addLatitudeBounds(ray, latitude.y, shift.y, 1.0, ELLIPSOID_MAX_LATITUDE_KIND, ELLIPSOID_MAX_LATITUDE_INDEX, intersections, outer)) {
    return;
  }
  let inner = intersectIntersections(outer, intersectHeight(ray, shape.innerInverseRadii, false));
  if (inner.entry.w != NO_HIT && inner.entry.w < 0.0 &&
      inner.exit.w > 0.0 && inner.exit.w < outer.exit.w) {
    // The ray starts in the hollow interior. Only the far side of the shell
    // is visible, and its entry keeps the inward-facing inner normal.
    setShapeIntersection(intersections, 0, RayShapeIntersection(inner.exit, outer.exit));
  } else {
    setShapeIntersection(intersections, 0, outer);
    if (inner.entry.w != NO_HIT) {
      let outerExit = (*intersections).boundaries[1];
      (*intersections).boundaries[1] = Boundary(inner.entry, false, true);
      (*intersections).boundaries[2] = Boundary(inner.exit, false, false);
      (*intersections).boundaries[3] = outerExit;
    }
  }
}

fn nearestPointAndRadiusOnEllipse(position: vec2f, radii: vec2f) -> vec3f {
  let p = abs(position);
  var trigonometry = vec2f(0.7071067811865476);
  var estimate = radii * trigonometry;
  var evolute = shape.evoluteScale * trigonometry * trigonometry * trigonometry;
  for (var i = 0; i < 3; i++) {
    let intersection = normalize(p - evolute) * length(estimate - evolute);
    trigonometry = normalize(clamp((intersection + evolute) / radii, vec2f(0.0), vec2f(1.0)));
    estimate = radii * trigonometry;
    evolute = shape.evoluteScale * trigonometry * trigonometry * trigonometry;
  }
  return vec3f(estimate * sign(position), length(estimate - evolute));
}

fn convertLocalToShapeSpaceDerivative(position: vec3f) -> mat3x3f {
  let distance = max(length(position.xy), 0.000001);
  let radial = position.xy / distance;
  let east = vec3f(-radial.y, radial.x, 0.0);
  let relativeEllipse = vec2f(distance, position.z);
  let surface = nearestPointAndRadiusOnEllipse(relativeEllipse, shape.ellipsoidRadii.xz);
  let normal = normalize(surface.xy * shape.ellipsoidInverseRadiiSquared.xz);
  let north = vec3f(-normal.y * radial, abs(normal.x));
  let belowSurface = dot(relativeEllipse, relativeEllipse) < dot(surface.xy, surface.xy);
  let height = length(relativeEllipse - surface.xy) * select(1.0, -1.0, belowSurface);
  let up = normalize(cross(east, north));
  return mat3x3f(east / distance, north / (surface.z + height), up);
}

fn scaleShapeUvToShapeSpace(uv: vec3f) -> vec3f {
  let scale = shape.ellipsoidLocalToShapeUvScale;
  let longitude = uv.x * 6.28318530718 / select(1.0, scale.x, ELLIPSOID_SHAPE_LONGITUDE);
  let latitude = uv.y * 3.14159265359 / select(1.0, scale.y, ELLIPSOID_SHAPE_LATITUDE);
  return vec3f(longitude, latitude, uv.z / scale.z);
}

fn radialOffset(point: vec2f) -> f32 {
  let radius = length(point);
  // Compute radius - x without cancellation near the positive x axis.
  if (point.x <= 0.0) {
    return radius - point.x;
  }
  return point.y * (point.y / (radius + point.x));
}

fn convertEcToDeltaShape(position: vec3f) -> vec3f {
  let sinLatitude = shape.cameraLatitudeSinCos.x;
  let cosLatitude = shape.cameraLatitudeSinCos.y;
  let radii = shape.cameraProjectionRadii;
  var enu = shape.ellipsoidEcToEastNorthUp * position;
  let xy = vec2f(radii.x - enu.y * sinLatitude + enu.z * cosLatitude, enu.x);
  let longitude = atan2(xy.y, xy.x);
  let dx = radialOffset(xy);
  enu += vec3f(-enu.x, -dx * sinLatitude, dx * cosLatitude);

  let zx = vec2f(radii.y + enu.z, enu.y);
  let latitude = atan2(zx.y, zx.x);
  let height = enu.z + radialOffset(zx);
  return vec3f(longitude, latitude, height);
}

fn convertEcToDeltaTile(position: vec3f) -> vec3f {
  let delta = convertEcToDeltaShape(position);
  let scale = shape.ellipsoidLocalToShapeUvScale;
  var longitude = delta.x / 6.28318530718;
  if (ELLIPSOID_SHAPE_LONGITUDE) {
    let camera = (shape.cameraPositionCartographic.x + 3.14159265359) / 6.28318530718;
    longitude -= floor(fract(camera - shape.ellipsoidShapeUvLongitudeRangeOrigin) + longitude);
    longitude *= scale.x;
  }
  let latitude = delta.y / 3.14159265359 * select(1.0, scale.y, ELLIPSOID_SHAPE_LATITUDE);
  return vec3f(longitude, latitude, delta.z * scale.z) * exp2(f32(uniforms.cameraTileCoordinates.w));
}
