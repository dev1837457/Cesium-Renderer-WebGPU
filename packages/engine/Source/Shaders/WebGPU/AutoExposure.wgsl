const firstPass = FIRST_PASS;

@group(0) @binding(0) var colorTexture: texture_2d<f32>;
FINAL_BINDINGS

@fragment fn main(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let origin = vec2i(position.xy) * 3;
    let dimensions = vec2i(textureDimensions(colorTexture));
    var sum = 0.0;
    var contributors = 0.0;
    for (var y = 0; y < 3; y++) {
        for (var x = 0; x < 3; x++) {
            let coordinate = origin + vec2i(x, y);
            if all(coordinate < dimensions) {
                let texel = textureLoad(colorTexture, coordinate, 0);
                if firstPass {
                    sum += dot(texel.rgb, vec3f(0.2126, 0.7152, 0.0722));
                    contributors += 1.0;
                } else {
                    sum += texel.r * texel.g;
                    contributors += texel.g;
                }
            }
        }
    }
    var luminance = sum / max(contributors, 0.00000001);
    FINAL_REDUCTION
    return vec4f(luminance, contributors / 9.0, 0.0, 1.0);
}
