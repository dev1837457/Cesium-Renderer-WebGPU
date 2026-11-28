fn clipAgainstPlanes(
    planes: texture_2d<f32>,
    transform: mat4x4f,
    count: u32,
    unionRegions: bool,
    positionEC: vec3f,
) -> f32 {
    let dimensions = textureDimensions(planes);
    var edgeDistance = select(0.0, 3.402823e38, unionRegions);
    var outsideAll = true;
    for (var index = 0u; index < count; index++) {
        let column = index % dimensions.x;
        let row = dimensions.y - 1u - index / dimensions.x;
        let plane = transform * textureLoad(planes, vec2i(i32(column), i32(row)), 0);
        let distance = dot(vec4f(positionEC, 1.0), plane) / length(plane.xyz);
        if unionRegions {
            if distance <= 0.0 {
                discard;
            }
            edgeDistance = min(edgeDistance, distance);
        } else {
            outsideAll = outsideAll && distance <= 0.0;
            edgeDistance = max(edgeDistance, distance);
        }
    }
    if !unionRegions && outsideAll {
        discard;
    }
    return edgeDistance;
}
