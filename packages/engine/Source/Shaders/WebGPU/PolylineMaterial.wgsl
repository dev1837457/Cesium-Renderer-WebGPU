fn samplePolylineMaterial(
    position: vec2f,
    uv: vec2f,
    angle: f32,
    lineWidth: f32,
    viewport: vec3f,
    options: vec3f,
    primary: vec4f,
    secondary: vec4f,
) -> vec4f {
    let s = uv.x;
    let t = uv.y;
    var color = primary;
    switch u32(options.x) {
        case 1u: {
            let windowY = viewport.y - position.y;
            let along = cos(angle) * position.x - sin(angle) * windowY;
            let fraction = fract(along / max(options.y * viewport.z, 0.000001));
            let bit = u32(floor(16.0 * fraction));
            let dashVisible = (u32(options.z) & (1u << bit)) != 0u;
            color = select(secondary, primary, dashVisible);
        }
        case 2u: {
            let interior = 0.5 * (lineWidth - options.y) / lineWidth;
            let width = max(fwidth(t), 0.00001);
            let factor = 1.0 - smoothstep(interior - width, interior + width, abs(t - 0.5));
            color = mix(secondary, primary, factor);
        }
        case 3u: {
            let power = options.y;
            let taper = options.z;
            var glow = power / max(abs(t - 0.5), 0.00001) - 2.0 * power;
            if taper < 0.99999 {
                glow *= min(1.0, taper / max(0.5 - s * 0.5, 0.00001) - 2.0 * taper);
            }
            color = vec4f(max(vec3f(glow - 1.0) + primary.rgb, primary.rgb), clamp(glow, 0.0, 1.0) * primary.a);
        }
        case 4u: {
            let base = 1.0 - clamp(abs(fwidth(s)) * 10.0 * viewport.z, 0.0001, 1.0);
            let halfWidth = select(0.15, 0.5 * (1.0 - s) / (1.0 - base), s >= base);
            let smoothing = max(fwidth(t), 0.00001);
            let alpha = 1.0 - smoothstep(halfWidth - smoothing, halfWidth + smoothing, abs(t - 0.5));
            color = vec4f(primary.rgb, primary.a * alpha);
        }
        default: {}
    }
    return color;
}
