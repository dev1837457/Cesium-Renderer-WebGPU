const atmosphereThickness = 111000.0;

fn sphereIntersection(origin: vec3f, direction: vec3f, radius: f32) -> vec2f {
  let projection = dot(origin, direction);
  let delta = projection * projection - dot(origin, origin) + radius * radius;
  if (delta < 0.0) {
    return vec2f(-1.0);
  }
  let root = sqrt(delta);
  return vec2f(-projection - root, -projection + root);
}

struct AtmosphereScattering {
  rayleigh: vec3f,
  mie: vec3f,
  transmittance: f32,
}

fn approximateTanh(value: f32) -> f32 {
  let square = value * value;
  return clamp(value * (27.0 + square) / (27.0 + 9.0 * square), -1.0, 1.0);
}

fn integrateAtmosphere(
  camera: vec3f,
  primaryDirection: vec3f,
  primaryLength: f32,
  light: vec3f,
  innerRadius: f32,
  rayleighCoefficient: vec4f,
  mieCoefficient: vec4f,
) -> AtmosphereScattering {
  let outerRadius = innerRadius + atmosphereThickness;
  let shell = sphereIntersection(camera, primaryDirection, outerRadius);
  let start = max(shell.x, 0.0);
  let stop = min(shell.y, primaryLength);
  let lengthInShell = stop - start;
  if (lengthInShell <= 0.0) {
    return AtmosphereScattering(vec3f(0.0), vec3f(0.0), 0.0);
  }

  let horizonWeight = 0.5 * (1.0 + approximateTanh(1.0e-7 * shell.y / primaryLength));
  let insideWeight = 0.5 * (1.0 - approximateTanh(shell.x - atmosphereThickness));
  let primarySteps = 16 - i32(insideWeight * 12.0);
  let lightSteps = 4 - i32(insideWeight * 2.0);
  let stepIncrease = insideWeight * (1.0 - horizonWeight) * lengthInShell /
    (f32(primarySteps * (primarySteps + 1)) * 0.5);
  var stepLength = max(1.0 - insideWeight, horizonWeight) * lengthInShell /
    max(7.0 * insideWeight, f32(primarySteps));
  var distance = start;
  var opticalDepth = vec2f(0.0);
  var rayleighTotal = vec3f(0.0);
  var mieTotal = vec3f(0.0);
  let heightScale = vec2f(rayleighCoefficient.w, mieCoefficient.w);

  for (var i = 0; i < primarySteps; i++) {
    let samplePosition = camera + primaryDirection * (distance + stepLength);
    let sampleHeight = length(samplePosition) - innerRadius;
    let density = exp(-sampleHeight / heightScale) * stepLength;
    opticalDepth += density;
    let lightRange = sphereIntersection(samplePosition, light, outerRadius);
    let lightStep = lightRange.y / f32(lightSteps);
    var lightDepth = vec2f(0.0);
    for (var j = 0; j < lightSteps; j++) {
      let lightPosition = samplePosition + light * (lightStep * (f32(j) + 0.5));
      let lightHeight = length(lightPosition) - innerRadius;
      lightDepth += exp(-lightHeight / heightScale) * lightStep;
    }
    let totalDepth = opticalDepth + lightDepth;
    let attenuation = exp(-(mieCoefficient.xyz * totalDepth.y + rayleighCoefficient.xyz * totalDepth.x));
    rayleighTotal += density.x * attenuation;
    mieTotal += density.y * attenuation;
    stepLength += stepIncrease;
    distance += stepLength;
  }

  let transmittance = length(exp(-(rayleighCoefficient.xyz * opticalDepth.x + mieCoefficient.xyz * opticalDepth.y)));
  return AtmosphereScattering(rayleighCoefficient.xyz * rayleighTotal, mieCoefficient.xyz * mieTotal, transmittance);
}

fn atmosphereColor(
  scattering: AtmosphereScattering,
  cosine: f32,
  asymmetry: f32,
  intensity: f32,
) -> vec3f {
  let cosineSquared = cosine * cosine;
  let asymmetrySquared = asymmetry * asymmetry;
  let rayleighPhase = 3.0 / 50.2654824574 * (1.0 + cosineSquared);
  let miePhase = 3.0 / 25.1327412287 * ((1.0 - asymmetrySquared) * (cosineSquared + 1.0)) /
    (pow(max(1.0 + asymmetrySquared - 2.0 * cosine * asymmetry, 1.0e-7), 1.5) * (2.0 + asymmetrySquared));
  return (rayleighPhase * scattering.rayleigh + miePhase * scattering.mie) * intensity;
}

fn toneMap(color: vec3f) -> vec3f {
  let minimum = min(min(color.r, color.g), color.b);
  let offset = select(0.04, minimum - 6.25 * minimum * minimum, minimum < 0.08);
  let adjusted = max(color - offset, vec3f(0.0));
  let peak = max(max(adjusted.r, adjusted.g), adjusted.b);
  if (peak < 0.76) {
    return adjusted;
  }
  let compressed = 1.0 - 0.24 * 0.24 / (peak + 0.24 - 0.76);
  let desaturation = 1.0 - 1.0 / (0.15 * (peak - compressed) + 1.0);
  return mix(adjusted * compressed / peak, vec3f(compressed), desaturation);
}

fn shiftColor(color: vec3f, shift: vec3f) -> vec3f {
  let peak = max(max(color.r, color.g), color.b);
  let low = min(min(color.r, color.g), color.b);
  if (peak <= 1.0e-7) {
    return color;
  }
  let range = peak - low;
  var hue = 0.0;
  if (range > 1.0e-7) {
    if (peak == color.r) {
      hue = (color.g - color.b) / range;
    } else if (peak == color.g) {
      hue = 2.0 + (color.b - color.r) / range;
    } else {
      hue = 4.0 + (color.r - color.g) / range;
    }
    hue /= 6.0;
  }
  let saturation = clamp(range / peak + shift.y, 0.0, 1.0);
  let brightness = max(peak + shift.z, 0.0);
  let phases = clamp(abs(fract(vec3f(hue + shift.x) + vec3f(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, vec3f(0.0), vec3f(1.0));
  return brightness * mix(vec3f(1.0), phases, saturation);
}
