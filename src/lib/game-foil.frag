#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform sampler2D artwork, maskMap, pattern1, pattern2;
uniform int mode;
uniform float seconds, underlayRadius;
uniform vec4 st1, st2;
uniform vec3 motion1, motion2, normalPower;
uniform vec2 intensity;

// Angles, UV tiling and scroll rates come from the printing's material.
vec2 rotateUV(vec2 p, float degrees) {
    float angle = radians(degrees);
    float c = cos(angle), s = sin(angle);
    return mat2(c, s, -s, c) * (p - 0.5) + 0.5;
}
vec2 patternUV(vec4 st, vec3 motion) {
    return rotateUV(uv * st.xy + st.zw, motion.z) + seconds * motion.xy;
}
vec3 frameLight(vec3 base, vec4 pattern, float power, float area) {
    vec3 lit = base * (1.0 + pattern.rgb * power);
    return mix(base, min(lit / (1.0 + 0.5 * lit), 1.0), area * pattern.a);
}

vec4 frameMask(vec4 mask) {
    ivec2 size = textureSize(maskMap, 0);
    if (any(lessThan(size, ivec2(2)))) return mask;
    vec2 distance = min(uv, 1.0 - uv) * vec2(size);
    if (any(greaterThanEqual(distance, vec2(1.5)))) return mask;

    ivec2 side = ivec2(step(vec2(0.5), uv));
    ivec2 corner = side * (size - 1);
    ivec2 inward = 1 - 2 * side;
    vec4 clipped = texelFetch(maskMap, corner, 0);
    if (clipped.a != 0.0) return mask;
    vec4 horizontal = texelFetch(maskMap, corner + ivec2(inward.x, 0), 0);
    vec4 vertical = texelFetch(maskMap, corner + ivec2(0, inward.y), 0);
    if (min(horizontal.a, vertical.a) < 1.0 || texelFetch(maskMap, corner + inward, 0).a < 1.0) return mask;

    // Extend the foil through an isolated transparent corner texel. The detailed artwork alpha clips the silhouette.
    vec2 weight = clamp(1.5 - distance, 0.0, 1.0);
    vec4 extended = (horizontal + vertical) * 0.5;
    return clamp(mask + (extended - clipped) * weight.x * weight.y, 0.0, 1.0);
}

void main() {
    vec4 base = texture(artwork, uv);
    vec3 color = base.rgb;
    vec4 mask = texture(maskMap, uv);
    if (mode == 1) {
        vec4 sheen = texture(pattern1, patternUV(st1, motion1));
        color += color * sheen.rgb * intensity.x * sheen.a * mask.r * mask.a * (1.0 - mask.g);
    } else if (mode == 2) {
        mask = frameMask(mask);
        color = frameLight(color, texture(pattern1, patternUV(st1, motion1)), intensity.x, mask.r * mask.a);
        color = frameLight(color, texture(pattern2, patternUV(st2, motion2)), intensity.y, mask.b * mask.a);
    } else if (mode == 3) {
        // The detail card is viewed head-on. Its tangent-space view direction is +Z.
        float phase = 0.5 + 0.5 * sin(seconds * 6.2831853 / normalPower.z);
        float power = mix(normalPower.x, normalPower.y, phase);
        vec3 n = texture(pattern2, uv).rgb * 2.0 - 1.0;
        n = normalize(vec3(n.xy * power, mix(1.0, n.z, clamp(power, 0.0, 1.0))));
        float light = pow(max(1.0 - abs(n.z - 0.70710678), 0.0), 2.5);
        vec4 line = texture(pattern1, rotateUV(uv + seconds * motion1.xy, motion1.z));
        color += light * line.rgb * line.a * intensity.x * mask.r;
    }
    float alpha = base.a;
    if (underlayRadius > 0.0) {
        vec2 edgeDistance = min(uv, 1.0 - uv) * vec2(367.0, 512.0);
        float boundary = length(max(underlayRadius - edgeDistance, 0.0)) - underlayRadius;
        // Feather across one canvas pixel at the same rounded boundary as the SVG fallback.
        alpha *= 1.0 - smoothstep(-0.25, 0.25, boundary);
    }
    pixel = vec4(clamp(color, 0.0, 1.0) * alpha, alpha);
}
