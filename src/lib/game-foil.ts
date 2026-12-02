import catalog from '../../data/game-card-foil/index.json';
import { frameUnderlayRadius } from './game-face-layout';
import fragment from './game-foil.frag?raw';

type Pattern = { src: string; st: number[]; motion: number[]; intensity: number };
type Material = { mode: 'inside' | 'frame'; maps: Pattern[]; defaultSecondIntensity?: number } |
  { mode: 'normal'; line: string; normal: string; power: number[]; motion: number[]; intensity: number };
type Finish = { material: string; mask: string };
type Printing = { art?: Finish; frame?: Finish };

const materials = catalog.materials as Record<string, Material>;
const printings: Record<string, Printing> = catalog.printings;
const assets = import.meta.glob<string>('../../data/game-card-foil/*.webp', {
  eager: true, import: 'default', query: '?url&no-inline'
});
const movies = import.meta.glob<string>('../../data/game-card-motion/*.webm', {
  eager: true, import: 'default', query: '?url&no-inline'
});
function foilUrl(file: string) {
  return assets['../../data/game-card-foil/' + file];
}

const vertex = `#version 300 es
out vec2 uv;
void main() {
    vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    uv = corner;
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

// The exporter's stack is the illustration, optional underlays, then the printing's frame.
export function printingLayers(id: string, urls: string[]) {
  const print = printings[id];
  const movie = movies['../../data/game-card-motion/' + id + '.webm'];
  if (!print && !movie) return;
  return urls.map((src, i) => ({
    src, movie: i === 0 ? movie : undefined,
    finish: i === 0 ? print?.art : i === urls.length - 1 ? print?.frame : undefined
  }));
}

type Layer = { src: string; movie?: string; finish?: Finish };
export type FoilStatus = 'idle' | 'loading' | 'ready';
export type FoilFrame = 'unavailable' | 'still' | 'animated';

export async function drawFoil(canvas: HTMLCanvasElement, layers: Layer[], signal: AbortSignal, onFrame: (frame: FoilFrame) => void) {
  if (signal.aborted) return;
  const images = new Map<string, HTMLImageElement>();
  const tiled = new Set<string>();
  function load(src: string) {
    if (!src) throw new Error('Missing foil texture');
    if (images.has(src)) return;
    const image = new Image();
    image.src = src;
    images.set(src, image);
  }
  for (const { src, finish } of layers) {
    load(src);
    if (!finish) continue;
    load(foilUrl(finish.mask));
    const material = materials[finish.material];
    const patterns = material.mode === 'normal' ? [material.line, material.normal] : material.maps.map(p => p.src);
    for (const file of patterns) {
      const url = foilUrl(file);
      tiled.add(url);
      load(url);
    }
  }
  await Promise.all([...images.values()].map(image => image.decode()));
  if (signal.aborted) return;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false });
  if (!gl) { onFrame('unavailable'); return; }

  let animation = 0;
  let video: HTMLVideoElement | undefined;
  let frameCallback: number | undefined;
  let videoStartTimeout: number | undefined;
  function releaseVideo() {
    if (!video) return;
    const playback = video;
    video = undefined;
    window.clearTimeout(videoStartTimeout);
    if (frameCallback !== undefined) playback.cancelVideoFrameCallback(frameCallback);
    playback.pause();
    playback.removeAttribute('src');
    playback.load();
  }
  const loseContext = gl.getExtension('WEBGL_lose_context');
  function stop() {
    cancelAnimationFrame(animation);
    releaseVideo();
    onFrame('unavailable');
    if (!gl?.isContextLost()) loseContext?.loseContext();
  }
  signal.addEventListener('abort', stop, { once: true });
  canvas.addEventListener('webglcontextlost', stop, { signal });

  try {
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader error');
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Shader link error');
    gl.useProgram(program);
    const loc = (key: string) => gl.getUniformLocation(program, key);
    const uniforms = Object.fromEntries(['mode', 'seconds', 'underlayRadius', 'st1', 'st2', 'motion1', 'motion2', 'normalPower', 'intensity']
      .map(name => [name, loc(name)]));
    ['artwork', 'maskMap', 'pattern1', 'pattern2'].forEach((key, i) => gl.uniform1i(loc(key), i));

    const textures = new Map<string, WebGLTexture>();
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    for (const [src, image] of images) {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      if (!tiled.has(src)) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      textures.set(src, texture);
    }
    const white = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const drawLayers = layers.map(({ src, finish, movie }, index) => {
      const mat = finish && materials[finish.material];
      const noise = mat && mat.mode !== 'normal' ? mat.maps : [];
      const maps = mat?.mode === 'normal' ? [mat.line, mat.normal] : noise.map(p => p.src);
      // Bind complete textures even for samplers unused by this shader branch.
      const inputs = [src, finish && foilUrl(finish.mask), ...maps.map(foilUrl)];
      return (videoArtwork: WebGLTexture | null) => {
        for (let i = 0; i < 4; i++) {
          gl.activeTexture(gl.TEXTURE0 + i);
          const texture = i === 0 && movie ? videoArtwork : null;
          gl.bindTexture(gl.TEXTURE_2D, texture ?? textures.get(inputs[i] || '') ?? white);
        }
        gl.uniform1i(uniforms.mode, !mat ? 0 : mat.mode === 'inside' ? 1 : mat.mode === 'frame' ? 2 : 3);
        gl.uniform1f(uniforms.underlayRadius, index < layers.length - 1 ? frameUnderlayRadius : 0);
        if (mat?.mode === 'normal') {
          gl.uniform3fv(uniforms.normalPower, mat.power);
          gl.uniform3fv(uniforms.motion1, mat.motion);
          gl.uniform2f(uniforms.intensity, mat.intensity, 0);
        } else {
          noise.forEach((p, i) => {
            gl.uniform4fv(uniforms['st' + (i + 1)], p.st);
            gl.uniform3fv(uniforms['motion' + (i + 1)], p.motion);
          });
          gl.uniform2f(uniforms.intensity, noise[0]?.intensity ?? 0, noise[1]?.intensity ?? mat?.defaultSecondIntensity ?? 0);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
    });
    const movie = layers[0].movie;
    const videoTexture = movie ? gl.createTexture() : null;
    let presentedTime: number | undefined;
    let previousFrame = -1;
    let videoTextureInitialized = false;
    let frameDrawn: FoilFrame = 'unavailable';
    let playing = false;
    function playVideo(playback: HTMLVideoElement) {
      void playback.play().catch(() => {
        if (video === playback && (!videoTextureInitialized || playing)) releaseVideo();
      });
    }
    function onVideoFrame(_now: number, frame: VideoFrameCallbackMetadata) {
      presentedTime = frame.mediaTime;
      frameCallback = video?.requestVideoFrameCallback(onVideoFrame);
    }
    if (movie && videoTexture) {
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      video.src = movie;
      if (typeof video.requestVideoFrameCallback === 'function') {
        frameCallback = video.requestVideoFrameCallback(onVideoFrame);
      }
      const playback = video;
      playback.addEventListener('error', releaseVideo, { once: true });
      videoStartTimeout = window.setTimeout(releaseVideo, 1500);
      playVideo(playback);
    }
    const start = performance.now();
    function draw(now: number) {
      animation = 0;
      if (signal.aborted || !gl || gl.isContextLost()) return;
      const decoded = presentedTime ?? video?.currentTime;
      if (videoTexture && video && video.readyState >= video.HAVE_CURRENT_DATA && decoded !== undefined && previousFrame !== decoded) {
        previousFrame = decoded;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTexture);
        try {
          if (videoTextureInitialized) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            videoTextureInitialized = true;
            window.clearTimeout(videoStartTimeout);
            // Preload one frame for hidden cards, then wait for playback to be enabled.
            if (!playing) video.pause();
          }
        } catch {
          releaseVideo();
        }
      }
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uniforms.seconds, Math.max(0, now - start) / 1000);
      for (const layer of drawLayers) layer(videoTextureInitialized ? videoTexture : null);
      const frame = videoTextureInitialized ? 'animated' : 'still';
      if (frame !== frameDrawn) {
        if (gl.getError() !== gl.NO_ERROR) { stop(); return; }
        frameDrawn = frame;
        onFrame(frame);
      }
      if (playing || (video && !videoTextureInitialized)) animation = requestAnimationFrame(draw);
    }
    draw(start);

    return (active: boolean) => {
      if (playing === active || signal.aborted) return;
      playing = active;
      if (playing) {
        if (video?.paused) playVideo(video);
        if (!animation) animation = requestAnimationFrame(draw);
      } else if (videoTextureInitialized) {
        video?.pause();
      }
    };
  } catch (error) {
    stop();
    throw error;
  }
}
