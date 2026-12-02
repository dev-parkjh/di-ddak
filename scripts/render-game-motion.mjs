// Bake the rig on the CPU so the web page only decodes the selected card's loop.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import CanvasKitInit from 'canvaskit-wasm';
import { AnimationState, AnimationStateData, AtlasAttachmentLoader, BlendMode, ClippingAttachment,
  MeshAttachment, RegionAttachment, Skeleton, SkeletonJson, TextureAtlas } from '@esotericsoftware/spine-core';

const root = process.argv[2];
const file = name => readFile(join(root, name));
const config = JSON.parse(await file('settings.json'));
const kit = await CanvasKitInit();
const atlas = new TextureAtlas((await file('atlas.txt')).toString());
for (const page of atlas.pages) {
  // The CPU mesh loader only needs page dimensions for trimmed/rotated UVs.
  page.setTexture({ getImage: () => page, setFilters() {}, setWraps() {} });
}
const parser = new SkeletonJson(new AtlasAttachmentLoader(atlas));
parser.scale = config.scale;
const data = parser.readSkeletonData(JSON.parse(await file('skeleton.json')));
const skeleton = new Skeleton(data);
const state = new AnimationState(new AnimationStateData(data));
const track = state.setAnimation(0, config.animation, true);
const duration = track.animation.duration / config.timeScale;
// Sample the original rig at display cadence while keeping its exact loop duration.
const frames = Math.max(1, Math.round(duration * 60));
const width = 367, height = 512;
const surface = kit.MakeSurface(width, height);
const canvas = surface.getCanvas();
const background = kit.MakeImageFromEncoded(await file('background.png'));
const paint = new kit.Paint();
const imageInfo = { width, height, colorType: kit.ColorType.RGBA_8888,
  alphaType: kit.AlphaType.Unpremul, colorSpace: kit.ColorSpace.SRGB };
const pages = await Promise.all(config.pages.map(async (path, i) => {
  const image = kit.MakeImageFromEncoded(await file(path));
  // Spine's PNG stores premultiplied color. Feed those bytes to Skia explicitly.
  const info = { ...imageInfo, width: image.width(), height: image.height() };
  const pixels = image.readPixels(0, 0, info);
  const source = atlas.pages[i].pma
    ? kit.MakeImage({ ...info, alphaType: kit.AlphaType.Premul }, pixels, info.width * 4) : image;
  return source.makeShaderOptions(kit.TileMode.Clamp, kit.TileMode.Clamp, kit.FilterMode.Linear, kit.MipmapMode.None);
}));
const x = config.x[0] - config.origin[0], y = config.y[0] - config.origin[0];
const z = config.x[1] - config.origin[1], w = config.y[1] - config.origin[1];
const project = (vertices) => {
  for (let i = 0; i < vertices.length; i += 2) {
    const sx = vertices[i], sy = vertices[i + 1];
    vertices[i] = config.origin[0] + sx * x + sy * y;
    vertices[i + 1] = config.origin[1] + sx * z + sy * w;
  }
  return vertices;
};
const blends = { [BlendMode.Normal]: kit.BlendMode.SrcOver, [BlendMode.Additive]: kit.BlendMode.Plus,
  [BlendMode.Multiply]: kit.BlendMode.Multiply, [BlendMode.Screen]: kit.BlendMode.Screen };
function render() {
  canvas.clear(kit.TRANSPARENT);
  paint.setShader(null);
  paint.setAlphaf(1);
  paint.setBlendMode(kit.BlendMode.SrcOver);
  canvas.drawImageRectOptions(background, kit.XYWHRect(0, 0, background.width(), background.height()),
    kit.XYWHRect(0, 0, width, height), kit.FilterMode.Linear, kit.MipmapMode.None, paint);
  let clipping;
  for (const slot of skeleton.drawOrder) {
    const part = slot.getAttachment();
    if (slot.bone.active && part instanceof ClippingAttachment && !clipping) {
      const points = new Float32Array(part.worldVerticesLength);
      part.computeWorldVertices(slot, 0, points.length, points, 0, 2);
      const path = new kit.Path();
      path.addPoly(project(points), true);
      canvas.save();
      canvas.clipPath(path, kit.ClipOp.Intersect, true);
      path.delete();
      clipping = part;
    } else if (slot.bone.active && (part instanceof RegionAttachment || part instanceof MeshAttachment)) {
      const region = part instanceof RegionAttachment;
      const points = new Float32Array(region ? 8 : part.worldVerticesLength);
      if (region) part.computeWorldVertices(slot, points, 0, 2);
      else part.computeWorldVertices(slot, 0, points.length, points, 0, 2);
      const page = part.region.page;
      const coords = Float32Array.from(part.uvs, (n, i) => n * (i % 2 ? page.height : page.width));
      const colors = new Float32Array(points.length * 2);
      const tint = ['r', 'g', 'b', 'a'].map(k => slot.color[k] * part.color[k]);
      for (let i = 0; i < colors.length; i += 4) colors.set(tint, i);
      const mesh = kit.MakeVertices(kit.VertexMode.Triangles, project(points), coords, colors,
        region ? [0, 1, 2, 2, 3, 0] : part.triangles);
      paint.setShader(pages[atlas.pages.indexOf(page)]);
      paint.setBlendMode(blends[slot.data.blendMode]);
      canvas.drawVertices(mesh, kit.BlendMode.Modulate, paint);
      mesh.delete();
    }
    if (clipping && clipping.endSlot === slot.data) { canvas.restore(); clipping = null; }
  }
  if (clipping) canvas.restore();
  return canvas.readPixels(0, 0, imageInfo);
}

const encoder = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', width + 'x' + height,
  '-framerate', String(frames / duration), '-i', '-', '-an', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
  '-crf', '25', '-b:v', '0', '-cpu-used', '5', '-row-mt', '1', '-threads', '4', join(root, 'loop.webm')],
{ stdio: ['pipe', 'inherit', 'inherit'] });
const exited = once(encoder, 'close');
try {
  for (let i = 0; i < frames; i++) {
    if (i) state.update(duration * config.timeScale / frames);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    if (!encoder.stdin.write(render())) await once(encoder.stdin, 'drain');
  }
} finally { encoder.stdin.end(); }
if ((await exited)[0] !== 0) throw new Error('Could not encode the card animation');
