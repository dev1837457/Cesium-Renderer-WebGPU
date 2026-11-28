// Convert only the small camera-relative offset to geodetic coordinates.
// The camera's absolute coordinates are calculated in double precision by Cesium.
fn eyeToGeodeticDelta(positionEC: vec3f, eyeToEnu: mat4x4f, eye: vec3f, curvature: vec2f) -> vec3f {
  let offset = (eyeToEnu * vec4f(positionEC, 0.0)).xyz;
  let latitude = eye.y;
  let height = eye.z;
  let cosLatitude = cos(latitude);
  let sinLatitude = sin(latitude);
  let primeRadius = 1.0 / curvature.x;
  let meridianRadius = 1.0 / curvature.y;
  let equatorial = vec2f(
    (primeRadius + height) * cosLatitude - offset.y * sinLatitude + offset.z * cosLatitude,
    offset.x,
  );
  let longitudeDelta = atan2(equatorial.y, equatorial.x);
  let sinHalfLongitude = sin(longitudeDelta * 0.5);
  let rotationOffset = 2.0 * length(equatorial) * sinHalfLongitude * sinHalfLongitude;
  let meridionalHeight = offset.z + rotationOffset * cosLatitude;
  let meridian = vec2f(
    meridianRadius + height + meridionalHeight,
    offset.y - rotationOffset * sinLatitude,
  );
  let latitudeDelta = atan2(meridian.y, meridian.x);
  let sinHalfLatitude = sin(latitudeDelta * 0.5);
  let heightDelta = meridionalHeight + 2.0 * length(meridian) * sinHalfLatitude * sinHalfLatitude;
  return vec3f(longitudeDelta, latitudeDelta, heightDelta);
}
