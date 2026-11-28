struct Clipped {
    eye: vec3f,
    visible: bool,
}

fn clipAtNearPlane(start: vec3f, to: vec3f, near: f32) -> Clipped {
    let plane = -near;
    if start.z <= plane {
        return Clipped(start, true);
    }
    if to.z > plane {
        return Clipped(start, false);
    }
    let t = (plane - start.z) / (to.z - start.z);
    return Clipped(vec3f(mix(start.xy, to.xy, t), plane), true);
}

fn screenPosition(clip: vec4f, viewport: vec2f) -> vec2f {
    return clip.xy / max(clip.w, 0.000001) * 0.5 * viewport;
}

fn normalized2(v: vec2f) -> vec2f {
    let magnitude = length(v);
    if magnitude <= 0.000001 {
        return vec2f(0.0);
    }
    return v / magnitude;
}

struct PolylineJoin {
    clip: vec4f,
    eye: vec3f,
    direction: vec2f,
    visible: bool,
}

fn polylineJoin(
    current: vec3f,
    previous: vec3f,
    next: vec3f,
    usePrevious: bool,
    expandDirection: f32,
    width: f32,
    projection: mat4x4f,
    viewport: vec3f,
    near: f32,
) -> PolylineJoin {
    let p = clipAtNearPlane(current, select(next, previous, usePrevious), near);
    let pPrev = clipAtNearPlane(previous, current, near);
    let pNext = clipAtNearPlane(next, current, near);
    var clip = projection * vec4f(p.eye, 1.0);
    let screen = screenPosition(clip, viewport.xy);
    var backward = normalized2(screenPosition(projection * vec4f(pPrev.eye, 1.0), viewport.xy) - screen);
    var forward = normalized2(screenPosition(projection * vec4f(pNext.eye, 1.0), viewport.xy) - screen);
    if !pPrev.visible {
        backward = -forward;
    } else if !pNext.visible {
        forward = -backward;
    }

    let direction = select(forward, -backward, usePrevious);
    let otherDirection = select(-backward, forward, usePrevious);
    let left = vec2f(-direction.y, direction.x);
    let otherLeft = vec2f(-otherDirection.y, otherDirection.x);
    let sum = left + otherLeft;
    var miter = left;
    var halfWidth = width * 0.5;
    if length(sum) > 0.000001 &&
        length(previous - current) > 0.1 && length(next - current) > 0.1 {
        miter = normalize(sum);
        let sine = abs(direction.x * miter.y - direction.y * miter.x);
        halfWidth = min(width * 2.0, halfWidth / max(sine, 0.000001));
    }
    let offset = miter * expandDirection * halfWidth * viewport.z;
    clip = vec4f(clip.xy + 2.0 * offset * clip.w / viewport.xy, clip.zw);
    return PolylineJoin(clip, p.eye, direction, p.visible);
}
