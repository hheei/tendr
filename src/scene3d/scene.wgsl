// Balls and rods, each on a flat quad that faces the viewer: every pixel works out for itself where on the
// surface it is, so they are round at any size, and depth decides what is in front. As seen from far away
// (orthographic). Metal's version is made of this by build.rs.

struct View {
    // Which way in the scene is right, up, and towards the viewer.
    right: vec4<f32>,
    up: vec4<f32>,
    out: vec4<f32>,
    // What is in the middle of the picture; w: how far anything is from `depth_center`.
    center: vec4<f32>,
    depth_center: vec4<f32>,
    // Half the picture in the scene's units, then where `center` goes, from -1 to 1.
    half_size: vec2<f32>,
    moved: vec2<f32>,
    // One pixel in the scene's units.
    pixel: vec4<f32>,
}

struct Ball { at: vec3<f32>, radius: f32, color: vec4<f32> }
// `pixels`: a plain line this many pixels thick, 0 for a round rod.
struct Rod { from_: vec3<f32>, radius: f32, to: vec3<f32>, pixels: f32, color: vec4<f32> }

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> balls: array<Ball>;
@group(0) @binding(2) var<storage, read> rods: array<Rod>;

struct Pixel {
    @location(0) color: vec4<f32>,
    @builtin(frag_depth) depth: f32,
    @builtin(sample_mask) covered: u32,
}

// The four samples of a pixel, as all GPUs place them.
const SAMPLES = array<vec2<f32>, 4>(vec2(-0.125, 0.375), vec2(0.375, 0.125), vec2(-0.375, -0.125), vec2(0.125, -0.375));

fn seen(at: vec3<f32>) -> vec3<f32> {
    let v = at - view.center.xyz;
    return vec3(dot(v, view.right.xyz), dot(v, view.up.xyz), dot(at - view.depth_center.xyz, view.out.xyz));
}

fn on_screen(at: vec2<f32>) -> vec4<f32> {
    return vec4(at / view.half_size + view.moved, 0.5, 1.0);
}

fn depth_of(z: f32) -> f32 {
    return clamp(0.5 - 0.5 * z / view.center.w, 0.0, 1.0);
}

// Light as in OVITO: 0.4 all around, 0.6 from the viewer, and a white shine from the upper left.
fn lit(color: vec3<f32>, normal: vec3<f32>) -> vec4<f32> {
    let light = normalize(vec3(-1.8, 1.5, -0.2));
    let shine = max(0.0, 2.0 * dot(normal, light) * normal.z - light.z);
    return vec4(color * (0.4 + 0.6 * normal.z) + 0.25 * pow(shine, 6.0), 1.0);
}

struct BallCorner {
    @builtin(position) position: vec4<f32>,
    @location(0) offset: vec2<f32>,
    @location(1) @interpolate(flat) z_radius: vec2<f32>,
    @location(2) @interpolate(flat) color: vec4<f32>,
}

@vertex
fn ball_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> BallCorner {
    let ball = balls[index];
    let middle = seen(ball.at);
    let side = vec2(f32(corner & 1u), f32(corner >> 1u)) * 2.0 - 1.0;
    let offset = side * (ball.radius + view.pixel.x);
    return BallCorner(on_screen(middle.xy + offset), offset, vec2(middle.z, ball.radius), ball.color);
}

@fragment
fn ball_fragment(in: BallCorner) -> Pixel {
    let radius = in.z_radius.y;
    var samples = SAMPLES;
    var covered = 0u;
    for (var i = 0u; i < 4u; i++) {
        let at = in.offset + samples[i] * view.pixel.x;
        if dot(at, at) <= radius * radius { covered |= 1u << i; }
    }
    if covered == 0u { discard; }
    let height = sqrt(max(0.0, radius * radius - dot(in.offset, in.offset)));
    let normal = normalize(vec3(in.offset, height));
    return Pixel(lit(in.color.rgb, normal), depth_of(in.z_radius.x + height), covered);
}

struct RodCorner {
    @builtin(position) position: vec4<f32>,
    @location(0) offset: vec2<f32>,
    @location(1) @interpolate(flat) axis_z: vec4<f32>,
    @location(2) @interpolate(flat) length_radius_plain: vec3<f32>,
    @location(3) @interpolate(flat) color: vec4<f32>,
}

@vertex
fn rod_vertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> RodCorner {
    let rod = rods[index];
    let a = seen(rod.from_);
    let b = seen(rod.to);
    let long = max(distance(a, b), 1e-6);
    let axis = (b - a) / long;
    let radius = select(rod.radius, 0.5 * rod.pixels * view.pixel.x, rod.pixels > 0.0);
    let flat_long = length(axis.xy);
    let along = select(vec2(1.0, 0.0), axis.xy / max(flat_long, 1e-6), flat_long > 1e-4);
    let across = vec2(-along.y, along.x);
    let extra = radius + view.pixel.x;
    let offset = select(-extra, flat_long * long + extra, (corner & 1u) == 1u) * along
        + select(-extra, extra, (corner >> 1u) == 1u) * across;
    return RodCorner(on_screen(a.xy + offset), offset, vec4(axis, a.z), vec3(long, radius, rod.pixels), rod.color);
}

@fragment
fn rod_fragment(in: RodCorner) -> Pixel {
    let axis = in.axis_z.xyz;
    let long = in.length_radius_plain.x;
    let radius = in.length_radius_plain.y;
    let flat_long = length(axis.xy);
    if flat_long < 1e-4 { discard; } // straight at the viewer: only its end would show
    let along = axis.xy / flat_long;
    let across = vec2(-along.y, along.x);
    var samples = SAMPLES;
    var covered = 0u;
    for (var i = 0u; i < 4u; i++) {
        if abs(dot(in.offset + samples[i] * view.pixel.x, across)) <= radius { covered |= 1u << i; }
    }
    // Where the line of sight meets the surface, and how far along the rod that is.
    let side = clamp(dot(in.offset, across), -radius, radius);
    let round = sqrt(max(0.0, radius * radius - side * side)); // at the very edge it may come out below 0
    let reached = dot(in.offset, along);
    let height = (reached * axis.z + round) / flat_long;
    let far = reached * flat_long + height * axis.z;
    if covered == 0u || far < 0.0 || far > long { discard; }
    let normal = (vec3(in.offset, height) - far * axis) / radius;
    let color = select(lit(in.color.rgb, normal), vec4(in.color.rgb, 1.0), in.length_radius_plain.z > 0.0);
    return Pixel(color, depth_of(in.axis_z.w + height), covered);
}

// The finished picture, put into the window.
@group(0) @binding(3) var picture: texture_2d<f32>;

struct PictureCorner { @builtin(position) position: vec4<f32>, @location(0) at: vec2<f32> }

@vertex
fn picture_vertex(@builtin(vertex_index) corner: u32) -> PictureCorner {
    let at = vec2(f32(corner & 1u), f32(corner >> 1u));
    return PictureCorner(vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.5, 1.0), at);
}

@fragment
fn picture_fragment(in: PictureCorner) -> @location(0) vec4<f32> {
    let size = textureDimensions(picture);
    return textureLoad(picture, min(vec2<u32>(in.at * vec2<f32>(size)), size - 1u), 0);
}
