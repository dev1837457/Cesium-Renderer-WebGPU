fn matchesSelectedId(position: vec2i) -> bool {
  let pixel = clamp(position, vec2i(0), vec2i(textureDimensions(idTexture)) - 1);
  let id = textureLoad(idTexture, pixel, 0);
  for (var index = 0; index < i32(textureDimensions(selectedIds).x); index++) {
    if all(id == textureLoad(selectedIds, vec2i(index, 0), 0)) {
      return true;
    }
  }
  return false;
}
