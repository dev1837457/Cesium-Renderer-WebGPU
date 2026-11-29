struct VoxelUniforms {
  inverseProjection: mat4x4f,
  viewToLocal: mat4x4f,
  directionToLocal: mat4x4f,
  normal: mat4x4f,
  viewport: vec4f,
  ndcBounds: vec4f,
  cameraPositionLocal: vec4f,
  cameraDirectionLocal: vec4f,
  cameraTileUv: vec4f,
  cameraTileCoordinates: vec4i,
  dimensions: vec4i,
  inputDimensions: vec4i,
  paddingBefore: vec4i,
  megatextureTileCounts: vec4i,
  octree: vec4i,
  frustum: vec4f,
  pickColor: vec4f,
  stepAndDepth: vec4f,
  lightDirection: vec4f,
  inverseAtlasDimensions: vec4f,
}

@group(0) @binding(0) var<uniform> uniforms: VoxelUniforms;
@group(0) @binding(1) var octreeInternalNodes: texture_2d<f32>;
@group(0) @binding(2) var octreeLeafNodes: texture_2d<f32>;
@group(0) @binding(3) var boundPlanes: texture_2d<f32>;
@group(0) @binding(4) var clipPlanes: texture_2d<f32>;
@group(0) @binding(5) var depthBuffer: texture_2d<f32>;

struct VoxelAttributes {
  positionEC: vec3f,
  normalEC: vec3f,
}

struct VoxelSample {
  viewDirUv: vec3f,
  travelDistance: f32,
  stepCount: i32,
  tileIndex: i32,
  sampleIndex: i32,
  distanceToDepthBuffer: f32,
}

struct FragmentInput {
  attributes: VoxelAttributes,
  voxel: VoxelSample,
  metadata: Metadata,
  metadataStatistics: MetadataStatistics,
}

struct ModelMaterial {
  diffuse: vec3f,
  alpha: f32,
}

@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let bounds = uniforms.ndcBounds;
  let center = (bounds.xy + bounds.zw) * 0.5;
  let scale = (bounds.zw - bounds.xy) * 0.5;
  return vec4f(center + corners[index] * scale, 0.0, 1.0);
}

fn getTileAndUvCoordinate(positionEC: vec3f) -> TileAndUvCoordinate {
  let offset = uniforms.cameraTileUv.xyz + convertEcToDeltaTile(positionEC);
  let camera = uniforms.cameraTileCoordinates;
  if (ROOT_TILE_ONLY) {
    // A single-level tree has a fixed tile index and no parent transitions.
    let shapeUv = offset + vec3f(camera.xyz);
    var uv = clamp(shapeUv, vec3f(0.0), vec3f(1.0));
    if (WRAP_AXIS >= 0) {
      let axis = u32(max(WRAP_AXIS, 0));
      uv[axis] = fract(offset[axis]);
    }
    return TileAndUvCoordinate(vec4i(0), uv);
  }
  let maximum = (1 << u32(camera.w)) - 1;
  let unclamped = camera.xyz + vec3i(floor(offset));
  var tile = clamp(unclamped, vec3i(0), vec3i(maximum));
  var uv = clamp(offset - vec3f(tile - camera.xyz), vec3f(0.0), vec3f(1.0));
  if (WRAP_AXIS >= 0) {
    let axis = u32(max(WRAP_AXIS, 0));
    let period = maximum + 1;
    tile[axis] = ((unclamped[axis] % period) + period) % period;
    uv[axis] = fract(offset[axis]);
  }
  return TileAndUvCoordinate(vec4i(tile, camera.w), uv);
}

fn getStep(
  sample: SampleData, local: Ray, bounds: RayShapeIntersection, position: vec3f,
  time: f32, dimensions: vec3f, rootVoxelSize: vec3f,
) -> vec4f {
  let gradientMatrix = convertLocalToShapeSpaceDerivative(position);
  let gradient = local.direction * gradientMatrix;
  var size = rootVoxelSize;
  if (!ROOT_TILE_ONLY) {
    size *= exp2(-f32(sample.tileCoordinates.w));
  }
  let moving = abs(gradient) > vec3f(0.00000000001);
  let stepAlongRay = select(vec3f(VOXEL_INFINITY), size / abs(gradient), moving);
  let direction = sign(gradient);
  let samplePosition = sample.tileUv * dimensions;
  let entry = select(ceil(samplePosition), floor(samplePosition), direction > vec3f(0.0));
  let exit = entry + direction;
  let entryTimes = select(vec3f(-VOXEL_INFINITY), -abs(entry - samplePosition) * stepAlongRay, moving);
  let exitTimes = select(vec3f(VOXEL_INFINITY), abs(exit - samplePosition) * stepAlongRay, moving);
  let lastEntry = max(entryTimes.x, max(entryTimes.y, entryTimes.z));
  let firstExit = min(exitTimes.x, min(exitTimes.y, exitTimes.z));
  let normalLocal = gradientMatrix * (-direction * select(vec3f(0.0), vec3f(1.0), entryTimes == vec3f(lastEntry)));
  let normal = (uniforms.normal * vec4f(normalLocal, 0.0)).xyz;
  let surface = intersectionMax(bounds.entry, vec4f(normal, time + lastEntry));
  let fixedStep = min(stepAlongRay.x, min(stepAlongRay.y, stepAlongRay.z)) * uniforms.stepAndDepth.x;
  let shift = fixedStep * 0.001;
  let segment = min(firstExit, bounds.exit.w - time) + shift;
  return vec4f(surface.xyz, clamp(segment, fixedStep * 0.02, fixedStep + shift));
}

fn getRays(screen: vec2f) -> array<Ray, 2> {
  let ndc = screen * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let near = uniforms.inverseProjection * vec4f(ndc, -1.0, 1.0);
  if (uniforms.stepAndDepth.y != 0.0) {
    let eyeOrigin = vec3f(near.xy / near.w, 0.0);
    let eyeRayPoint = uniforms.inverseProjection * vec4f(ndc, 0.0, 1.0);
    let localOrigin = (uniforms.viewToLocal * vec4f(eyeOrigin, 1.0)).xyz;
    return array<Ray, 2>(
      Ray(localOrigin, uniforms.cameraDirectionLocal.xyz),
      Ray(eyeOrigin, normalize(eyeRayPoint.xyz)),
    );
  }
  // The perspective direction uses only the direction of the unprojected
  // point. Normalization cancels the homogeneous division's magnitude.
  let eyeDirection = normalize(near.xyz) * select(-1.0, 1.0, near.w >= 0.0);
  let localDirection = (uniforms.directionToLocal * vec4f(eyeDirection, 0.0)).xyz;
  return array<Ray, 2>(
    Ray(uniforms.cameraPositionLocal.xyz, localDirection),
    Ray(vec3f(0.0), eyeDirection),
  );
}

fn intersectDepth(screen: vec2f, pixel: vec2i, ray: Ray, intersections: ptr<function, Intersections>) {
  (*intersections).distanceToDepthBuffer = NO_HIT;
  if (uniforms.stepAndDepth.z == 0.0) {
    return;
  }
  let dimensions = vec2i(textureDimensions(depthBuffer));
  let packed = textureLoad(depthBuffer, clamp(pixel, vec2i(0), dimensions - 1), 0);
  let depth = dot(packed, vec4f(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  if (depth <= 0.0 || depth >= 1.0) {
    return;
  }
  let eyePosition = toEye(uniforms.inverseProjection, uniforms.frustum, screen, depth);
  let distance = dot(eyePosition - ray.position, ray.direction);
  (*intersections).distanceToDepthBuffer = distance;
  if (DEPTH_TEST) {
    setShapeIntersection(intersections, DEPTH_INDEX, RayShapeIntersection(
      vec4f(-ray.direction, distance), vec4f(ray.direction, VOXEL_INFINITY),
    ));
  }
}

// An exterior ray can start at the front shell without sorting if the
// other cutouts leave the shell entry intact.
fn firstEllipsoidShell(intersections: ptr<function, Intersections>) -> RayShapeIntersection {
  let entry = (*intersections).boundaries[0].surface;
  let inner = (*intersections).boundaries[1];
  if (entry.w <= 0.0 || inner.surface.w <= entry.w || inner.positive || !inner.entry) {
    return missingIntersection();
  }
  var exit = inner.surface;
  for (var i = 4; i < INTERSECTION_COUNT * 2; i += 2) {
    let cutoutEntry = (*intersections).boundaries[i].surface;
    let cutoutExit = (*intersections).boundaries[i + 1].surface.w;
    if (cutoutEntry.w == NO_HIT && cutoutExit == NO_HIT) {
      continue;
    }
    // Preserve the sort's handling of ties and of rays that start in a cutout.
    if (cutoutEntry.w == NO_HIT || cutoutExit == NO_HIT || cutoutExit < cutoutEntry.w ||
        cutoutEntry.w == exit.w || (cutoutEntry.w <= entry.w && cutoutExit >= entry.w)) {
      return missingIntersection();
    }
    if (cutoutEntry.w > entry.w && cutoutEntry.w < exit.w) {
      exit = cutoutEntry;
    }
  }
  (*intersections).index = -1;
  return RayShapeIntersection(entry, exit);
}

fn intersectScene(
  screen: vec2f, pixel: vec2i, local: Ray, eye: Ray,
  intersections: ptr<function, Intersections>,
) -> RayShapeIntersection {
  for (var i = 0; i < INTERSECTION_COUNT; i++) {
    setShapeIntersection(intersections, i, missingIntersection());
  }
  intersectShape(local, eye, intersections);
  if ((*intersections).boundaries[0].surface.w == NO_HIT) {
    return missingIntersection();
  }
  CLIP_INTERSECTIONS
  intersectDepth(screen, pixel, eye, intersections);
  if (ELLIPSOID_SHAPE) {
    let front = firstEllipsoidShell(intersections);
    if (front.entry.w != NO_HIT) {
      return front;
    }
  }
  initializeIntersections(intersections);
  for (var i = 0; i < INTERSECTION_COUNT; i++) {
    var interval = nextIntersection(intersections);
    if (interval.exit.w >= 0.0 && interval.entry.w != NO_HIT) {
      interval.entry = vec4f(interval.entry.xyz, max(interval.entry.w, 0.0));
      return interval;
    }
  }
  return missingIntersection();
}

fn raymarch(position: vec4f, pickMode: i32) -> vec4f {
  let screen = (position.xy - uniforms.viewport.xy) / uniforms.viewport.zw;
  let rays = getRays(screen);
  let local = rays[0];
  let eye = rays[1];
  var intersections: Intersections;
  var interval = intersectScene(screen, vec2i(position.xy), local, eye, &intersections);
  if (interval.entry.w == NO_HIT) {
    discard;
  }

  let maximumOpacity = select(0.98, 0.1, pickMode == 2);
  let statistics = getMetadataStatistics();
  // Each subdivision scales all axes by the same power of two. Compute the
  // shape-space conversion once per ray, outside the sample loop.
  let dimensions = vec3f(uniforms.dimensions.xyz);
  let rootVoxelSize = scaleShapeUvToShapeSpace(1.0 / dimensions);
  var time = interval.entry.w;
  var positionEC = eye.position + time * eye.direction;
  var octreeSample = traverseOctreeFromBeginning(getTileAndUvCoordinate(positionEC));
  var color = vec4f(0.0);
  for (var i = 0; i < 1000; i++) {
    let sample = octreeSample.samples[0];
    var step = vec4f(0.0);
    var normal = vec3f(0.0);
    let positionLocal = local.position + time * local.direction;
    if (MATERIAL_USES_STEP) {
      step = getStep(sample, local, interval, positionLocal, time, dimensions, rootVoxelSize);
      normal = select(-eye.direction, normalize(step.xyz), dot(step.xyz, step.xyz) > 0.0);
    }
    let metadata = sampleMetadata(octreeSample.samples);
    let voxel = VoxelSample(local.direction, step.w, i, sample.megatextureIndex, getSampleIndex(sample), intersections.distanceToDepthBuffer - time);
    let input = FragmentInput(VoxelAttributes(positionEC, normal), voxel, metadata, statistics);
    var material = ModelMaterial(vec3f(0.0), 0.0);
    fragmentMain(input, &material);
    let opacity = clamp(material.alpha, 0.0, 1.0);
    color += (1.0 - color.a) * vec4f(max(material.diffuse, vec3f(0.0)) * opacity, opacity);
    if (color.a > maximumOpacity) {
      color = vec4f(color.rgb, maximumOpacity);
      break;
    }

    // If the material doesn't use the step, skip its calculation entirely
    // when this sample ends the ray.
    if (!MATERIAL_USES_STEP) {
      step = getStep(sample, local, interval, positionLocal, time, dimensions, rootVoxelSize);
    }
    time += select(0.001, step.w, step.w > 0.0);
    if (time > interval.exit.w) {
      if (ELLIPSOID_SHAPE && intersections.index == -1) {
        intersections.index = 0;
        initializeIntersections(&intersections);
        // Consume the front shell already rendered above.
        _ = nextIntersection(&intersections);
      }
      interval = nextIntersection(&intersections);
      if (interval.entry.w == NO_HIT) {
        break;
      }
      time = interval.entry.w;
    }
    positionEC = eye.position + time * eye.direction;
    octreeSample = traverseOctreeFromExisting(getTileAndUvCoordinate(positionEC), octreeSample);
  }

  if (pickMode != 0) {
    if (color.a <= 0.0) {
      discard;
    }
    if (pickMode == 1) {
      return uniforms.pickColor;
    }
    return packVoxelPickId(octreeSample.samples[0]);
  }
  return vec4f(color.rgb, color.a / maximumOpacity);
}

@fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return raymarch(position, 0);
}

@fragment fn pick(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return raymarch(position, 1);
}

@fragment fn pickVoxel(@builtin(position) position: vec4f) -> @location(0) vec4f {
  return raymarch(position, 2);
}
