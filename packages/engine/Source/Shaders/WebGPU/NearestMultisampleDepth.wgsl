fn nearestMultisampleDepth(depthTexture: texture_depth_multisampled_2d, coordinates: vec2i) -> f32 {
  var depth = 1.0;
  for (var sample = 0; sample < 4; sample++) {
    depth = min(depth, textureLoad(depthTexture, coordinates, sample));
  }
  return depth;
}
