struct TranslucencyOutput {
    @location(0) accumulation: vec4f,
    @location(1) weight: vec4f,
    @builtin(frag_depth) depth: f32,
}

fn encodeTranslucency(color: vec4f, depth: f32, windowDepth: f32) -> TranslucencyOutput {
    let alpha = clamp(color.a, 0.0, 1.0);
    let z = abs(2.0 * windowDepth - 1.0) / 200.0;
    let weight = (pow(alpha + 0.01, 4.0) + clamp(0.003 / (0.00001 + pow(z, 4.0)), 0.01, 3000.0)) / 16.0;
    let scaledAlpha = alpha * weight;
    return TranslucencyOutput(vec4f(color.rgb * scaledAlpha, alpha), vec4f(scaledAlpha, 0.0, 0.0, 0.0), depth);
}
