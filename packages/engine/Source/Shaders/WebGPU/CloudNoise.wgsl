struct NoiseUniforms {
    dimensions: vec4f,
    offset: vec4f,
}

@group(0) @binding(0) var<uniform> uniforms: NoiseUniforms;

@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let vertices = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
    return vec4f(vertices[index], 0.0, 1.0);
}

fn randomPoint(cell: vec3f) -> vec3f {
    let first = dot(cell, vec3f(127.1, 311.7, 932.8));
    let second = dot(cell, vec3f(269.5, 183.3, 421.4));
    return fract(vec3f(sin(first - second), cos(first * second), first * second));
}

fn worleyNoise(position: vec3f) -> f32 {
    let detail = uniforms.dimensions.w;
    let period = uniforms.dimensions.x / detail;
    let center = floor(position);
    let point = fract(position);
    let noiseOffset = floor(uniforms.offset.xyz / detail);
    var nearest = 1000.0;
    for (var z = -1; z <= 1; z++) {
        for (var y = -1; y <= 1; y++) {
            for (var x = -1; x <= 1; x++) {
                let neighbor = vec3f(f32(x), f32(y), f32(z));
                let cell = center + neighbor;
                let wrapped = cell - period * floor(cell / period);
                let samplePoint = neighbor + randomPoint(wrapped + noiseOffset);
                nearest = min(nearest, length(point - samplePoint));
            }
        }
    }
    return nearest;
}

fn layeredNoise(position: vec3f, scale: f32) -> f32 {
    var sum = 0.0;
    var frequency = scale;
    var persistence = 0.625;
    for (var i = 0; i < 3; i++) {
        sum += worleyNoise(position * scale * frequency) * persistence;
        frequency *= 2.0;
        persistence *= 0.5;
    }
    return clamp(sum, 0.0, 1.0);
}

@fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let width = uniforms.dimensions.x;
    let slicesPerRow = width * uniforms.dimensions.z;
    let row = floor(position.y / width);
    let column = floor(position.x / width);
    let voxel = vec3f(position.x - column * width, position.y - row * width, column + row * slicesPerRow);
    let point = voxel / uniforms.dimensions.w;
    return vec4f(layeredNoise(point, 1.0), layeredNoise(point, 2.0), layeredNoise(point, 3.0), 1.0);
}
