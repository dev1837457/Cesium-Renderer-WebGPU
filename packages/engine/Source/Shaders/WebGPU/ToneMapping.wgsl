struct ToneMapping {
    options: vec4f,
    white: vec4f,
}

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
@group(0) @binding(1) var colorSampler: sampler;
AUTO_EXPOSURE_BINDING
@group(0) @binding(UNIFORM_BINDING) var<uniform> settings: ToneMapping;

fn aces(color: vec3f) -> vec3f {
    let mapped = (color * (color + vec3f(0.065)) - vec3f(0.0001)) /
        (color * (0.985 * color + vec3f(0.433)) + vec3f(0.238));
    return clamp(mapped, vec3f(0.0), vec3f(1.0));
}

fn filmicCurve(color: vec3f) -> vec3f {
    let shoulder = 0.22;
    let linearStrength = 0.30;
    let slope = 0.10;
    let toe = 0.20;
    let numerator = 0.01;
    let denominator = 0.30;
    return (color * (shoulder * color + vec3f(slope * linearStrength)) + vec3f(toe * numerator)) /
        (color * (shoulder * color + vec3f(linearStrength)) + vec3f(toe * denominator)) -
        vec3f(numerator / denominator);
}

fn pbrNeutral(color: vec3f) -> vec3f {
    let startCompression = 0.76;
    let value = min(color.r, min(color.g, color.b));
    let offset = select(0.04, value - 6.25 * value * value, value < 0.08);
    let adjusted = color - vec3f(offset);
    let peak = max(adjusted.r, max(adjusted.g, adjusted.b));
    if peak < startCompression {
        return adjusted;
    }

    let delta = 1.0 - startCompression;
    let compressed = 1.0 - delta * delta / (peak + delta - startCompression);
    let desaturation = 1.0 - 1.0 / (0.15 * (peak - compressed) + 1.0);
    return mix(adjusted * (compressed / peak), vec3f(compressed), desaturation);
}

@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
    let source = textureSample(colorTexture, colorSampler, uv);
    var color = max(source.rgb * (EXPOSURE), vec3f(0.0));
    switch u32(settings.options.z) {
        case 0u: { color = aces(color); }
        case 1u: { color = filmicCurve(color) / filmicCurve(vec3f(11.2)); }
        case 2u: { color = pbrNeutral(color); }
        case 3u: { color = color / (vec3f(1.0) + color); }
        case 4u: {
            let white = max(settings.white.rgb, vec3f(0.00001));
            color = color * (vec3f(1.0) + color / white) / (vec3f(1.0) + color);
        }
        default: {}
    }
    return vec4f(pow(max(color, vec3f(0.0)), vec3f(1.0 / settings.options.y)), source.a);
}
