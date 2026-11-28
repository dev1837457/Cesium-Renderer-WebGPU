const VOXEL_INFINITY: f32 = 1.0e20;
const NO_HIT: f32 = -2.0e20;

struct Ray {
  position: vec3f,
  direction: vec3f,
}

struct RayShapeIntersection {
  entry: vec4f,
  exit: vec4f,
}

struct Boundary {
  surface: vec4f,
  positive: bool,
  entry: bool,
}

struct Intersections {
  boundaries: array<Boundary, INTERSECTION_COUNT * 2>,
  index: i32,
  count: i32,
  surrounding: i32,
  insideShape: bool,
  distanceToDepthBuffer: f32,
}

fn missingIntersection() -> RayShapeIntersection {
  let miss = vec4f(0.0, 0.0, 0.0, NO_HIT);
  return RayShapeIntersection(miss, miss);
}

fn intersectionMax(first: vec4f, second: vec4f) -> vec4f {
  return select(first, second, second.w > first.w);
}

fn intersectIntersections(first: RayShapeIntersection, second: RayShapeIntersection) -> RayShapeIntersection {
  if (first.entry.w == NO_HIT || second.entry.w == NO_HIT ||
      first.exit.w < second.entry.w || second.exit.w < first.entry.w) {
    return missingIntersection();
  }
  return RayShapeIntersection(
    intersectionMax(first.entry, second.entry),
    select(first.exit, second.exit, second.exit.w < first.exit.w),
  );
}

fn setShapeIntersection(
  intersections: ptr<function, Intersections>,
  index: i32,
  interval: RayShapeIntersection,
) {
  (*intersections).boundaries[index * 2] = Boundary(interval.entry, index == 0, true);
  (*intersections).boundaries[index * 2 + 1] = Boundary(interval.exit, index == 0, false);
}

fn initializeIntersections(intersections: ptr<function, Intersections>) {
  var count = 0;
  for (var index = 0; index < INTERSECTION_COUNT * 2; index++) {
    let current = (*intersections).boundaries[index];
    if (current.surface.w == NO_HIT) {
      continue;
    }
    var position = count;
    while (position > 0 && (*intersections).boundaries[position - 1].surface.w > current.surface.w) {
      (*intersections).boundaries[position] = (*intersections).boundaries[position - 1];
      position -= 1;
    }
    (*intersections).boundaries[position] = current;
    count += 1;
  }
  (*intersections).count = count;
}

fn nextIntersection(intersections: ptr<function, Intersections>) -> RayShapeIntersection {
  let count = (*intersections).count;
  var interval = missingIntersection();
  while ((*intersections).index < count) {
    let boundary = (*intersections).boundaries[(*intersections).index];
    (*intersections).index += 1;
    (*intersections).surrounding += select(-1, 1, boundary.entry);
    if (boundary.positive) {
      (*intersections).insideShape = boundary.entry;
    }
    let insideShape = (*intersections).insideShape;
    let surrounding = (*intersections).surrounding;
    if (surrounding == 1 && insideShape && boundary.entry == boundary.positive) {
      interval.entry = boundary.surface;
    }

    let shapeExit = !boundary.entry && boundary.positive && surrounding == 0;
    let cutoutEntry = boundary.entry && !boundary.positive && surrounding == 2 && insideShape;
    if (shapeExit || cutoutEntry) {
      interval.exit = boundary.surface;
      if (shapeExit) {
        (*intersections).index = count;
      }
      break;
    }
  }
  return interval;
}
