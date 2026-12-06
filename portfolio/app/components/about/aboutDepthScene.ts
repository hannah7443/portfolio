import * as THREE from "three";
import {
  CARD_H,
  CARDS,
  CAROUSEL,
  CLUSTERS,
  HERO_BOX,
  IMG,
  SQUARES,
  VIDEOS,
  type Cluster,
  type ClusterId,
  type ImageKey,
} from "./aboutDepthData";

// The 3D About page's WebGL scene, ported from about-depth-reference.html (app/ABOUT_DEPTH_SPEC.md):
// photos, squares, sketch lines and the grid room live in one three.js scene with a real depth
// buffer, so nothing flickers; the labels and the center card are a flat DOM overlay that this
// projects onto the scene each frame. The math and tuning values are the reference's.

/* ================= config ================= */
const P = 1600;
const CX = 864;
const CY = 558;
export const FW = 1728;
export const FH = 1117;
const SIZE_COMP = 0.35;
/** Floating square planes alive at once (the spec's 24, raised for a busier field). */
const PLANES_LIVE = 34;
/** The opening: photos open out from a line down their middles over REVEAL_MS, cluster after cluster. */
const REVEAL_WAIT = 60;
/** Frames in a row on time that count as the page having settled. */
const SETTLE_FRAMES = 4;
const SETTLE_MAX = 3000;
/** The scene's photos are decoded at this width: about twice the widest is drawn. */
const SCENE_PHOTO_W = 1024;
const REVEAL_MS = 850;
const REVEAL_STAGGER = 110;
/** Strokes thinner than the spec's (Hannah's call; never under a pixel). The squares keep their full white. */
const STROKE_SCALE = 0.65;
/** Planes (or a plane and a photo) that overlap on screen stay at least this far apart in z, so they never z-fight. */
const MIN_DEPTH_GAP = 60;
/** How far the camera turns with the mouse, edge to edge, in degrees: left/right (the spec's 9) and up/down. */
const SWING_Y = 9;
const SWING_X = 6;
const MAX_PLANE_OVERLAP = 0.08;
const ROOM = { hw: 1500, hh: 1000, front: 300, back: -6000, cell: 250 };
/** Nothing covers the videos: the WXDU radio video and the Chopin video (the piano photo). */
const KEEP_CLEAR: [ClusterId, Box][] = [
  ["dj", [148, 608, 327, 908]],
  ["piano", [680, 46, 1018, 277]],
];
/**
 * Clusters spread apart in a window wider (or taller) than the frame, by this share of its extra
 * room, and always stay this far (frame px) inside the screen's sides / top and bottom, so a cluster
 * by the edge (figma) isn't cut off in a full-screen window.
 */
const SPREAD = 1;
const EDGE_X = 90;
const EDGE_Y = 24;
/** The center card drawn bigger than Figma's 673 × 339 (Hannah's call). */
export const CARD_SCALE = 1.24;
const HERO_CX = (HERO_BOX[0] + HERO_BOX[2]) / 2;
const HERO_CY = (HERO_BOX[1] + HERO_BOX[3]) / 2;
const HERO_HW = ((HERO_BOX[2] - HERO_BOX[0]) / 2) * CARD_SCALE;
const HERO_HH = ((HERO_BOX[3] - HERO_BOX[1]) / 2) * CARD_SCALE;
/** Around the center card, kept clear of floating planes so the middle doesn't clutter. */
const CALM_ZONE: Box = [
  HERO_CX - HERO_HW - 140,
  HERO_CY - HERO_HH - 100,
  HERO_CX + HERO_HW + 140,
  HERO_CY + HERO_HH + 100,
];

/**
 * Emphasis while a cluster's card is open: the camera dollies in a little (so the scene and card
 * zoom gently), turns a few degrees toward that cluster, and the other clusters dim.
 */
const FOCUS_DOLLY = 110;
const FOCUS_TURN_Y = 4;
const FOCUS_TURN_X = 2.5;
const FOCUS_DIM = 0.55;
/** Clusters whose own square groups always sit behind their photos, so their video covers them. */
const VIDEO_CLUSTERS = new Set(["dj", "piano"]);
const CLUSTER_WEIGHT: Partial<Record<ClusterId, number>> = { dj: 0.35 };

type Box = [number, number, number, number];

/** Keeps square planes off the card: the widest slide of every card, plus a margin (spec §7a). */
const CARD_ZONE: Box = (() => {
  const ids = Object.keys(CAROUSEL) as (keyof typeof CAROUSEL)[];
  const maxW =
    Math.max(
      ...ids.map(
        (id) =>
          Math.max(...CAROUSEL[id].map((p) => CARD_H * p[1])) + CARDS[id].tw,
      ),
    ) * CARD_SCALE;
  const cx = (HERO_BOX[0] + HERO_BOX[2]) / 2;
  const cy = (HERO_BOX[1] + HERO_BOX[3]) / 2;
  const hh = (CARD_H * CARD_SCALE) / 2;
  return [cx - maxW / 2 - 24, cy - hh - 24, cx + maxW / 2 + 24, cy + hh + 24];
})();

/* ================= helpers ================= */
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const overlaps = (a: Box, b: Box) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
function overlapFrac(a: Box, b: Box) {
  const i: Box = [
    Math.max(a[0], b[0]),
    Math.max(a[1], b[1]),
    Math.min(a[2], b[2]),
    Math.min(a[3], b[3]),
  ];
  return i[2] <= i[0] || i[3] <= i[1]
    ? 0
    : area(i) / Math.max(1, Math.min(area(a), area(b)));
}
const boxDist = (x: number, y: number, b: Box) =>
  Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));

/** Screen target (sx, sy) in Figma px + depth z → three.js position + scale that lands on the Figma spot (spec §3). */
function place(sx: number, sy: number, z: number) {
  const f = (P - z) / P;
  return { x: (sx - CX) * f, y: -(sy - CY) * f, z, k: Math.pow(f, SIZE_COMP) };
}
/** Depth cues from z (spec §5). */
function cues(z: number) {
  return {
    bright: clamp(1 + z / 1300, 0.5, 1.06),
    gray: clamp(0.95 + z / 1600, 0.55, 1),
  };
}

/* ================= shaders ================= */
const PHOTO_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// uDecode: video textures reach the shader still sRGB-encoded (three.js only decodes them in its own
// materials), so they're decoded here; otherwise the output encoding brightens them twice (a washed-out, whitish look).
const PHOTO_FS = `uniform sampler2D map; uniform float uBright; uniform vec2 uB; uniform vec4 uCrop; uniform float uDecode; uniform float uReveal; varying vec2 vUv;
  vec3 toLinear(vec3 c){ return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(vec3(.04045), c)); }
  void main(){
    // The opening: shown only within uReveal of its width, about a line down its middle, which
    // carries the photo's white edge while it opens.
    float open = abs(vUv.x - .5) - uReveal * .5;
    if (open > 0.0) discard;
    vec4 c = texture2D(map, vUv * uCrop.xy + uCrop.zw); if (uDecode > .5) c.rgb = toLinear(c.rgb); c.rgb *= uBright;
    if (vUv.x < uB.x || vUv.x > 1.0 - uB.x || vUv.y < uB.y || vUv.y > 1.0 - uB.y || open > -uB.x) c.rgb = mix(c.rgb, vec3(1.0), .55);
    gl_FragColor = vec4(c.rgb, 1.0);
    #include <colorspace_fragment>
  }`;
const SQ_VS = `attribute float aOn; attribute float aFill; attribute vec2 aStroke;
  varying float vOn; varying float vFill; varying vec2 vS; varying vec2 vUv;
  void main(){ vOn = aOn; vFill = aFill; vS = aStroke; vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`;
const SQ_FS = `uniform float uGray; varying float vOn; varying float vFill; varying vec2 vS; varying vec2 vUv;
  void main(){ if (vOn < .5) discard;
    // At least one screen pixel of stroke: thinner outlines break up and shimmer as the camera moves.
    vec2 s = max(vS, fwidth(vUv));
    bool edge = vUv.x < s.x || vUv.x > 1.0 - s.x || vUv.y < s.y || vUv.y > 1.0 - s.y;
    if (!edge && vFill < .5) discard;
    gl_FragColor = vec4(vec3(uGray), 1.0); }`;
const LN_VS = `attribute float aT; attribute float aStart; attribute float aDur; varying float vT; varying float vStart; varying float vDur;
  void main(){ vT = aT; vStart = aStart; vDur = aDur; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const LN_FS = `uniform float uTime; uniform float uGray; varying float vT; varying float vStart; varying float vDur;
  void main(){ float p = clamp((uTime - vStart) / vDur, 0.0, 1.0); if (vT > p) discard; gl_FragColor = vec4(vec3(uGray), 1.0); }`;

/* ================= types ================= */
type Sq = {
  g: Group;
  i: number;
  base: boolean;
  filled: boolean;
  on: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
};
type Group = {
  id: string;
  own: string;
  gen: boolean;
  cx: number;
  cy: number;
  w: number;
  h: number;
  local?: boolean;
  zOff?: number;
  zBase?: number;
  /** Its depth as laid out (cluster depth plus offset, or its own). */
  z?: number;
  mesh: THREE.InstancedMesh;
  mat: THREE.ShaderMaterial;
  sq: Sq[];
  lids: THREE.Object3D[];
  aOn: Float32Array;
  aFill: Float32Array;
  dirty: boolean;
  sketch?: boolean;
  lines?: THREE.LineSegments | null;
  lineMat?: THREE.ShaderMaterial | null;
  lt?: number;
  ldir?: number;
  lmax?: number;
};
type ClusterState = {
  def: Cluster;
  group: THREE.Group;
  cx: number;
  cy: number;
  photos: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
  k: number;
  z: number;
  bright: number;
  baseBright: number;
  pulse: number;
  labAnchor: THREE.Vector3;
};
type Cell = {
  x: number;
  y: number;
  w: number;
  h: number;
  sw: number;
  base: boolean;
};

export type AboutSceneOptions = {
  /** The letterboxed 1728 × 1117 box; the canvas goes in first. */
  stage: HTMLElement;
  /** The overlay, scaled to the stage. */
  overlay: HTMLElement;
  /** Each video photo's mute button wrapper, placed at the video's top-right corner every frame. */
  videoButtons?: Partial<Record<ImageKey, HTMLElement | null>>;
  /** Each cluster's label element (on the stage, not the overlay), projected onto its cluster every frame. */
  labels: Record<ClusterId, HTMLElement>;
  /** Wraps the center card; follows the card's anchor at the hero center. */
  cardPos: HTMLElement;
  /** A photo was clicked (raycast). */
  onSelect: (id: ClusterId, photo: ImageKey) => void;
  /** No drift, no pops or flicker: the static depth cues still apply. */
  reducedMotion: boolean;
  /** Runs straight after each frame renders, while the canvas still holds it (the labels' glass reads it). */
  afterRender?: () => void;
  /**
   * Called once the page is drawing smoothly after its heavy start (building the scene, the
   * glass's first frame, the photos' uploads): the openings start from here, not mid-stutter.
   */
  onSettled?: () => void;
};

export type AboutScene = {
  /** The pointer is over a label (DOM), or left it (null). */
  setLabelHover: (id: ClusterId | null) => void;
  /** Turns one scene video's sound on (the rest off), or all off (null). */
  setAudible: (key: ImageKey | null) => void;
  /** Pulses a cluster's photos when its card opens. */
  pulse: (id: ClusterId) => void;
  /** The cluster whose card is open (emphasis), or null for the intro card. */
  setFocus: (id: ClusterId | null) => void;
  /** The playhead (s) of the scene's copy of this video file, so a card can play in step with it. */
  videoTime: (src: string) => number | null;
  dispose: () => void;
};

/** Builds the scene into `stage`; returns null if WebGL isn't available (the page then shows the flat fallback). */
export function createAboutScene(o: AboutSceneOptions): AboutScene | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    return null;
  }
  const { stage, overlay, labels, cardPos, onSelect, reducedMotion } = o;
  const motionOn = !reducedMotion;
  const popsOn = !reducedMotion;

  const rng = mulberry32((Math.random() * 9999) | 0);
  const random = (a = 1, b?: number) =>
    b === undefined ? rng() * a : a + rng() * (b - a);
  const pick = <T>(arr: T[]) => arr[(rng() * arr.length) | 0];
  const shuffle = <T>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = (rng() * (i + 1)) | 0;
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  // Every timer goes through `later`, so disposing (epoch++) cancels them all.
  let epoch = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const e = epoch;
    const t = setTimeout(() => {
      timers.delete(t);
      if (e === epoch) fn();
    }, ms);
    timers.add(t);
  };

  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "absolute",
    inset: "0",
    display: "block",
  });
  stage.prepend(canvas);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x000000, 3200, 9000);
  const camera = new THREE.PerspectiveCamera(
    (2 * Math.atan(FH / 2 / P) * 180) / Math.PI,
    FW / FH,
    1,
    20000,
  );
  camera.position.set(0, 0, P);
  const world = new THREE.Group();
  scene.add(world);

  /*
   * Fit: the 1728 × 1117 frame is fitted (contained) in the stage, but the canvas fills the whole
   * stage and the camera sees past the frame's edges, so the room carries on to the sides of a
   * wider window (or above and below a taller one) instead of stopping in black bars.
   */
  let fitF = 1;
  /** Set once the clusters exist, so fit() can spread them. */
  let spreadReady = false;
  let vw = FW;
  let vh = FH;
  let ox = 0;
  let oy = 0;
  const fit = () => {
    vw = stage.clientWidth || FW;
    vh = stage.clientHeight || FH;
    fitF = Math.min(vw / FW, vh / FH);
    ox = (vw - FW * fitF) / 2;
    oy = (vh - FH * fitF) / 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(vw, vh);
    camera.aspect = vw / vh;
    camera.fov = (2 * Math.atan(vh / fitF / 2 / P) * 180) / Math.PI;
    camera.updateProjectionMatrix();
    overlay.style.transform = `translate(${ox}px, ${oy}px) scale(${fitF})`;
    buildRoom();
    if (spreadReady) {
      spreadClusters();
      layoutClusters();
    }
  };
  /** The part of the frame's space on screen: wider (or taller) than the frame itself. */
  const visible = (): Box => [
    -ox / fitF,
    -oy / fitF,
    FW + ox / fitF,
    FH + oy / fitF,
  ];

  /* ---------- grid room ---------- */
  let roomGeo = new THREE.BufferGeometry();
  let roomSize = "";
  /** The room grows with a wider (or taller) window than the frame, so its walls stay off screen. */
  const roomGeometry = () => {
    const { front, back, cell } = ROOM;
    const hw = Math.ceil((ROOM.hw * Math.max(1, vw / fitF / FW)) / cell) * cell;
    const hh = Math.ceil((ROOM.hh * Math.max(1, vh / fitF / FH)) / cell) * cell;
    const key = `${hw}x${hh}`;
    if (key === roomSize) return null;
    roomSize = key;
    const geo = new THREE.BufferGeometry();
    const v: number[] = [];
    const seg = (a: number[], b: number[]) => v.push(...a, ...b);
    for (let z = front; z >= back; z -= cell) {
      seg([-hw, -hh, z], [hw, -hh, z]);
      seg([-hw, hh, z], [hw, hh, z]);
      seg([-hw, -hh, z], [-hw, hh, z]);
      seg([hw, -hh, z], [hw, hh, z]);
    }
    for (let x = -hw; x <= hw + 0.1; x += cell) {
      seg([x, -hh, front], [x, -hh, back]);
      seg([x, hh, front], [x, hh, back]);
    }
    for (let y = -hh; y <= hh + 0.1; y += cell) {
      seg([-hw, y, front], [-hw, y, back]);
      seg([hw, y, front], [hw, y, back]);
    }
    seg([-hw, -hh, back], [hw, -hh, back]);
    seg([hw, -hh, back], [hw, hh, back]);
    seg([hw, hh, back], [-hw, hh, back]);
    seg([-hw, hh, back], [-hw, -hh, back]);
    geo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    return geo;
  };
  // A little brighter than the spec's #444 (Hannah's call), and the fog starts further back.
  const roomMat = new THREE.LineBasicMaterial({
    color: 0x6e6e6e,
    fog: true,
    depthWrite: false,
  });
  const room = new THREE.LineSegments(roomGeo, roomMat);
  room.renderOrder = -1;
  world.add(room);
  function buildRoom() {
    const geo = roomGeometry();
    if (!geo) return;
    roomGeo.dispose();
    roomGeo = geo;
    room.geometry = geo;
  }

  /* ---------- photos ---------- */
  // Photos decode off the main thread, at about the size they're drawn (the cards show the
  // full-size files): a 2000px photo decoded and uploaded at once stalls a frame.
  const bitmaps = typeof createImageBitmap === "function";
  const loader = bitmaps
    ? new THREE.ImageBitmapLoader().setOptions({
        imageOrientation: "flipY",
        premultiplyAlpha: "none",
        resizeWidth: SCENE_PHOTO_W,
        resizeQuality: "high",
      })
    : new THREE.TextureLoader();
  const textures: THREE.Texture[] = [];
  const photoMeshes: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] =
    [];
  const videos: HTMLVideoElement[] = [];
  const videoByKey: Partial<Record<ImageKey, HTMLVideoElement>> = {};
  /** A photo's texture, or a playing video's (muted, looped) cropped to cover the plane. */
  const photoTexture = (
    key: ImageKey,
    w: number,
    crop: THREE.Vector4,
    h: number,
    onReady: () => void,
  ) => {
    const src = VIDEOS[key];
    // object-fit: cover, in uv space, once the image's size is known.
    const cover = (iw: number, ih: number) => {
      const r = iw / ih / (w / h);
      if (r > 1) crop.set(1 / r, 1, (1 - 1 / r) / 2, 0);
      else crop.set(1, r, 0, (1 - r) / 2);
    };
    if (!src) {
      const tex = new THREE.Texture();
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = 4;
      if (bitmaps) tex.flipY = false; // flipped as it decodes
      const done = (img: { width: number; height: number }) => {
        tex.image = img;
        tex.needsUpdate = true;
        cover(img.width, img.height);
        // Uploaded now, a frame ahead of its opening, rather than in the frame it opens in.
        renderer.initTexture(tex);
        onReady();
      };
      if (loader instanceof THREE.ImageBitmapLoader)
        loader.load(IMG[key], (bmp) => done(bmp));
      else loader.load(IMG[key], (img) => done(img));
      return tex;
    }
    const video = document.createElement("video");
    Object.assign(video, {
      src,
      muted: true,
      loop: true,
      playsInline: true,
      crossOrigin: "anonymous",
    });
    video.addEventListener("loadedmetadata", () =>
      cover(video.videoWidth, video.videoHeight),
    );
    video.addEventListener("loadeddata", onReady, { once: true });
    video.play().catch(() => {});
    videos.push(video);
    videoByKey[key] = video;
    return new THREE.VideoTexture(video);
  };
  /**
   * The page's opening: each photo opens out from a line down its middle once it has loaded (staggered by
   * `delay` ms, and never before the page has had a moment to settle).
   */
  /** When the page started drawing smoothly (see onSettled); Infinity until then. */
  let settledAt = Infinity;
  const builtAt = performance.now();
  let smoothFrames = 0;
  const photoMesh = (key: ImageKey, w: number, h: number, delay: number) => {
    const crop = new THREE.Vector4(1, 1, 0, 0);
    const reveal = { at: Infinity, delay };
    const tex = photoTexture(key, w, crop, h, () => {
      reveal.at = performance.now();
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    textures.push(tex);
    const mat = new THREE.ShaderMaterial({
      vertexShader: PHOTO_VS,
      fragmentShader: PHOTO_FS,
      uniforms: {
        map: { value: tex },
        // Covers the plane with the image, cropping its sides or top and bottom when their shapes differ.
        uCrop: { value: crop },
        uDecode: { value: VIDEOS[key] ? 1 : 0 },
        uBright: { value: 1 },
        uB: { value: new THREE.Vector2(1.1 / w, 1.1 / h) },
        uReveal: { value: 0 },
      },
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.userData.reveal = reveal;
    mesh.visible = false;
    return mesh;
  };
  /** How far a photo has opened, 0 to 1 (eased). */
  const revealOf = (m: THREE.Object3D, now: number) => {
    const rv = m.userData.reveal as { at: number; delay: number };
    // Once loaded, and once the page has settled (plus its place in the stagger).
    const at = Math.max(rv.at, settledAt + REVEAL_WAIT + rv.delay);
    if (now < at) return 0;
    if (!motionOn) return 1;
    const t = Math.min(1, (now - at) / REVEAL_MS);
    return 1 - Math.pow(1 - t, 3);
  };

  /* ---------- clusters ---------- */
  const clusters = {} as Record<ClusterId, ClusterState>;
  /** Where each video photo's mute button goes: its top-right corner, in its cluster's space. */
  const videoAnchors: {
    key: ImageKey;
    id: ClusterId;
    at: THREE.Vector3;
    mesh?: THREE.Object3D;
  }[] = [];
  CLUSTERS.forEach((def, ci) => {
    const [x0, y0, x1, y1] = def.box;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const group = new THREE.Group();
    world.add(group);
    const photos = def.items.map(([key, x, y, w, h], i) => {
      if (VIDEOS[key])
        videoAnchors.push({
          key,
          id: def.id,
          at: new THREE.Vector3(x + w - cx, -(y - cy), i * 10),
        });
      const m = photoMesh(key, w, h, ci * REVEAL_STAGGER + i * 70);
      m.position.set(x + w / 2 - cx, -(y + h / 2 - cy), i * 10);
      Object.assign(m.userData, { cluster: def.id, key });
      group.add(m);
      photoMeshes.push(m);
      const anchorFor = videoAnchors.find((v) => v.key === key);
      if (anchorFor) anchorFor.mesh = m;
      return m;
    });
    clusters[def.id] = {
      def,
      group,
      cx,
      cy,
      photos,
      k: 1,
      z: 0,
      bright: 1,
      baseBright: 1,
      pulse: -1e9,
      labAnchor: new THREE.Vector3(
        def.lab.x - cx,
        -(def.lab.y - cy),
        def.items.length * 10 + 30,
      ),
    };
  });
  const ids = CLUSTERS.map((c) => c.id);

  /* Spread: each cluster's offset (frame px) for the window's shape; see SPREAD. */
  const shift = Object.fromEntries(
    ids.map((id) => [id, { x: 0, y: 0 }]),
  ) as Record<ClusterId, { x: number; y: number }>;
  const shifted = (id: ClusterId, b: Box): Box => [
    b[0] + shift[id].x,
    b[1] + shift[id].y,
    b[2] + shift[id].x,
    b[3] + shift[id].y,
  ];
  /** Every photo's screen box and depth, to keep planes from z-fighting with them. */
  let photoRects: { box: Box; z: number }[] = [];
  let labelRects: Box[] = [];
  let keepClear: Box[] = [];
  const spreadClusters = () => {
    const [vx0, vy0, vx1, vy1] = visible();
    const grow = (extra: number) => 1 + clamp(extra, 0, 0.5) * SPREAD;
    const gx = grow((vx1 - vx0) / FW - 1);
    const gy = grow((vy1 - vy0) / FH - 1);
    for (const def of CLUSTERS) {
      const c = clusters[def.id];
      // Its box as drawn: nearer clusters show a little larger than in Figma (SIZE_COMP).
      const f = (P - def.z) / P;
      const big = Math.pow(f, SIZE_COMP - 1);
      const hw = ((def.box[2] - def.box[0]) / 2) * big;
      const hh = ((def.box[3] - def.box[1]) / 2) * big;
      const dx = (c.cx - CX) * (gx - 1);
      const dy = (c.cy - CY) * (gy - 1);
      shift[def.id].x = Math.min(
        Math.max(dx, vx0 + EDGE_X - (c.cx - hw)),
        vx1 - EDGE_X - (c.cx + hw),
      );
      shift[def.id].y = Math.min(
        Math.max(dy, vy0 + EDGE_Y - (c.cy - hh)),
        vy1 - EDGE_Y - (c.cy + hh),
      );
    }
    photoRects = CLUSTERS.flatMap((c) =>
      c.items.map(([, x, y, w, h]) => ({
        box: shifted(c.id, [x, y, x + w, y + h]),
        z: c.z,
      })),
    );
    labelRects = CLUSTERS.map((c) =>
      shifted(c.id, [
        c.lab.x - 8,
        c.lab.y - 14,
        c.lab.x + c.lab.w + 8,
        c.lab.y + c.lab.h + 8,
      ]),
    );
    keepClear = KEEP_CLEAR.map(([id, b]) => shifted(id, b));
  };

  let hoverId: ClusterId | null = null;
  const layoutClusters = () => {
    for (const id of ids) {
      const c = clusters[id];
      const z = c.def.z;
      const p = place(c.cx + shift[id].x, c.cy + shift[id].y, z);
      const q = cues(z);
      c.group.position.set(p.x, p.y, p.z);
      c.k = p.k;
      c.group.scale.setScalar(p.k);
      c.baseBright = q.bright;
      c.z = z;
    }
  };

  /* ---------- squares: one InstancedMesh per rigid group ---------- */
  let groups: Group[] = [];
  let squares: Sq[] = [];
  const unitQuad = new THREE.PlaneGeometry(1, 1);

  const makeGroup = (
    opts: Omit<
      Group,
      "mesh" | "mat" | "sq" | "lids" | "aOn" | "aFill" | "dirty"
    >,
    cells: Cell[],
  ) => {
    const n = cells.length;
    const geo = unitQuad.clone();
    const aOn = new Float32Array(n);
    const aFill = new Float32Array(n);
    const aStroke = new Float32Array(n * 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SQ_VS,
      fragmentShader: SQ_FS,
      side: THREE.DoubleSide,
      uniforms: { uGray: { value: 1 } },
    });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.frustumCulled = false;
    const m4 = new THREE.Matrix4();
    const g: Group = {
      ...opts,
      mesh,
      mat,
      sq: [],
      lids: [],
      aOn,
      aFill,
      dirty: true,
    };
    cells.forEach((c, i) => {
      m4.makeScale(c.w, c.h, 1);
      m4.setPosition(c.x, c.y, 0);
      mesh.setMatrixAt(i, m4);
      aStroke[i * 2] = (c.sw * STROKE_SCALE) / c.w;
      aStroke[i * 2 + 1] = (c.sw * STROKE_SCALE) / c.h;
      g.sq.push({
        g,
        i,
        base: c.base,
        filled: false,
        on: false,
        x: c.x,
        y: c.y,
        w: c.w,
        h: c.h,
      });
    });
    geo.setAttribute("aOn", new THREE.InstancedBufferAttribute(aOn, 1));
    geo.setAttribute("aFill", new THREE.InstancedBufferAttribute(aFill, 1));
    geo.setAttribute("aStroke", new THREE.InstancedBufferAttribute(aStroke, 2));
    groups.push(g);
    squares.push(...g.sq);
    return g;
  };
  const setOn = (s: Sq, on: boolean) => {
    s.on = on;
    s.g.aOn[s.i] = on ? 1 : 0;
    s.g.dirty = true;
  };
  const setFill = (s: Sq, on: boolean) => {
    s.filled = on;
    s.g.aFill[s.i] = on ? 1 : 0;
    s.g.dirty = true;
  };
  const killLines = (g: Group) => {
    if (!g.lines) return;
    g.mesh.remove(g.lines);
    g.lines.geometry.dispose();
    g.lineMat?.dispose();
    g.lines = null;
    g.lineMat = null;
  };
  const disposeGroup = (g: Group) => {
    killLines(g);
    g.mesh.parent?.remove(g.mesh);
    g.mesh.geometry.dispose();
    g.mat.dispose();
    g.mesh.dispose();
    g.lids.forEach((l) => {
      const face = l.children[0] as THREE.Mesh<
        THREE.PlaneGeometry,
        THREE.MeshBasicMaterial
      >;
      face.geometry.dispose();
      face.material.dispose();
    });
  };

  /* Hannah's Figma squares: rigid groups; the lids become real hinged faces. */
  const corners = (s: (typeof SQUARES)[number]) => {
    const [a, c, tx, b, d, ty] = s.m;
    return [
      [0, 0],
      [s.w, 0],
      [s.w, s.h],
      [0, s.h],
    ].map(([x, y]) => [a * x + c * y + tx, b * x + d * y + ty]);
  };
  const aabb = (pts: number[][]): Box => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const addOriginalSquares = () => {
    const byGrp: Record<string, (typeof SQUARES)[number][]> = {};
    SQUARES.forEach((src) => (byGrp[src.grp] ||= []).push(src));
    Object.entries(byGrp).forEach(([name, srcs]) => {
      const own = srcs[0].own;
      const flat = srcs.filter((s) => !s.t3);
      const lids = srcs.filter((s) => s.t3);
      const qs = flat.map((s) => aabb(corners(s)));
      const box = qs.reduce<Box>(
        (b, q) => [
          Math.min(b[0], q[0]),
          Math.min(b[1], q[1]),
          Math.max(b[2], q[2]),
          Math.max(b[3], q[3]),
        ],
        [1e9, 1e9, -1e9, -1e9],
      );
      const gcx = (box[0] + box[2]) / 2;
      const gcy = (box[1] + box[3]) / 2;
      const cells = flat.map((s, i) => {
        const q = qs[i];
        return {
          x: (q[0] + q[2]) / 2 - gcx,
          y: -((q[1] + q[3]) / 2 - gcy),
          w: q[2] - q[0],
          h: q[3] - q[1],
          sw: s.sw,
          base: s.fill,
        };
      });
      const local = !own.startsWith("~");
      const g = makeGroup(
        {
          id: name,
          own,
          gen: false,
          cx: gcx,
          cy: gcy,
          w: box[2] - box[0],
          h: box[3] - box[1],
          local,
        },
        cells,
      );
      // Lids: hinged to the nearest square's facing edge, folded 90° back into the screen.
      lids.forEach((L) => {
        const lq = aabb(corners(L));
        const lx = (lq[0] + lq[2]) / 2;
        const ly = (lq[1] + lq[3]) / 2;
        let best: { q: Box; d: number } | null = null;
        for (const q of qs) {
          const d = Math.hypot(lx - (q[0] + q[2]) / 2, ly - (q[1] + q[3]) / 2);
          if (!best || d < best.d) best = { q, d };
        }
        const q = best!.q;
        const dx = lx - (q[0] + q[2]) / 2;
        const dy = ly - (q[1] + q[3]) / 2;
        const side =
          Math.abs(dy) >= Math.abs(dx)
            ? dy < 0
              ? "t"
              : "b"
            : dx < 0
              ? "l"
              : "r";
        const ew = q[2] - q[0];
        const eh = q[3] - q[1];
        const depth = Math.min(ew, eh);
        const mx = (q[0] + q[2]) / 2 - gcx;
        const my = -((q[1] + q[3]) / 2 - gcy);
        const pivot = new THREE.Object3D();
        const horiz = side === "t" || side === "b";
        const face = new THREE.Mesh(
          new THREE.PlaneGeometry(horiz ? ew : depth, horiz ? depth : eh),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide,
            fog: false,
          }),
        );
        if (side === "t") {
          pivot.position.set(mx, my + eh / 2, 0);
          face.position.y = depth / 2;
          pivot.rotation.x = -Math.PI / 2;
        }
        if (side === "b") {
          pivot.position.set(mx, my - eh / 2, 0);
          face.position.y = -depth / 2;
          pivot.rotation.x = Math.PI / 2;
        }
        if (side === "r") {
          pivot.position.set(mx + ew / 2, my, 0);
          face.position.x = depth / 2;
          pivot.rotation.y = Math.PI / 2;
        }
        if (side === "l") {
          pivot.position.set(mx - ew / 2, my, 0);
          face.position.x = -depth / 2;
          pivot.rotation.y = -Math.PI / 2;
        }
        pivot.add(face);
        g.mesh.add(pivot);
        g.lids.push(pivot);
        pivot.visible = false;
      });
      if (local) {
        const c = clusters[own as ClusterId];
        g.zOff = VIDEO_CLUSTERS.has(own)
          ? -random(70, 140)
          : rng() < 0.5
            ? random(90, 140)
            : -random(70, 150);
        g.mesh.position.set(gcx - c.cx, -(gcy - c.cy), g.zOff);
        c.group.add(g.mesh);
      } else {
        // Bridge plane: at the depth between the card and its cluster.
        const target = CLUSTERS.find((c) => c.id === own.slice(1))!;
        const dh = boxDist(gcx, gcy, HERO_BOX);
        const dc = boxDist(gcx, gcy, target.box);
        g.zBase = (target.z * dh) / (dh + dc + 1e-6);
        world.add(g.mesh);
      }
    });
  };

  /* Floating planes (the reference video's look): carved grids and blocks, tucked in front of and behind the clusters. */
  const carve = (cells: [number, number][], frac: number) => {
    const key = (x: number, y: number) => `${x},${y}`;
    const set = new Set(cells.map(([x, y]) => key(x, y)));
    const DIRS = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    const nb = (x: number, y: number) =>
      DIRS.filter(([dx, dy]) => set.has(key(x + dx, y + dy))).length;
    const connected = () => {
      const start = set.values().next().value;
      if (!start) return true;
      const seen = new Set([start]);
      const q = [start];
      while (q.length) {
        const [x, y] = q.pop()!.split(",").map(Number);
        for (const [dx, dy] of DIRS) {
          const k = key(x + dx, y + dy);
          if (set.has(k) && !seen.has(k)) {
            seen.add(k);
            q.push(k);
          }
        }
      }
      return seen.size === set.size;
    };
    let left = Math.round(cells.length * frac);
    let guard = 0;
    while (left > 0 && guard++ < 400) {
      const live = [...set].map((k) => k.split(",").map(Number));
      const edge = live.filter(([x, y]) => nb(x, y) < 4);
      const cand = edge.filter(([x, y]) => nb(x, y) <= 2);
      const [x, y] = pick(cand.length && rng() < 0.8 ? cand : edge);
      set.delete(key(x, y));
      if (!connected()) {
        set.add(key(x, y));
        continue;
      }
      left--;
    }
    return [...set].map((k) => k.split(",").map(Number) as [number, number]);
  };
  const planeCells = (): { cells: [number, number, boolean][]; cw: number } => {
    // Sizes and mix rebalanced from the spec (45% tables of 11–22px cells, blocks of 16–44px):
    // fewer fine grids, bigger cells, so the field isn't mostly small squares.
    if (rng() < 0.35) {
      const cols = random(3, 8) | 0;
      const rows = random(3, 8) | 0;
      let cells: [number, number][] = [];
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) cells.push([x, y]);
      cells = carve(cells, random(0.22, 0.45));
      return {
        cells: cells.map(([x, y]) => [x, y, rng() < 0.28]),
        cw: random(15, 28),
      };
    }
    const n = random(2, 9) | 0;
    const cells: [number, number][] = [[0, 0]];
    const seen = new Set(["0,0"]);
    const wide = rng() < 0.35;
    while (cells.length < n) {
      const [px, py] = pick(cells);
      const [dx, dy] = pick(
        wide
          ? [
              [0, 1],
              [0, 1],
              [1, 0],
              [0, -1],
            ]
          : [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ],
      );
      const k = `${px + dx},${py + dy}`;
      if (!seen.has(k)) {
        seen.add(k);
        cells.push([px + dx, py + dy]);
      }
    }
    return {
      cells: cells.map(([x, y]) => [x, y, rng() < 0.7]),
      cw: random(22, 58),
    };
  };
  const boxOf = (g: Group): Box => [
    g.cx - g.w / 2,
    g.cy - g.h / 2,
    g.cx + g.w / 2,
    g.cy + g.h / 2,
  ];

  const layoutGroup = (g: Group) => {
    let z: number;
    if (g.local) z = clusters[g.own as ClusterId].def.z + (g.zOff ?? 0);
    else {
      z = g.zBase ?? 0;
      const p = place(g.cx, g.cy, z);
      g.mesh.position.set(p.x, p.y, p.z);
      g.mesh.scale.setScalar(p.k);
    }
    g.z = z;
    const gray = cues(z).gray;
    g.mat.uniforms.uGray.value = gray;
    g.lids.forEach((l) =>
      (
        l.children[0] as THREE.Mesh<
          THREE.PlaneGeometry,
          THREE.MeshBasicMaterial
        >
      ).material.color.setRGB(gray, gray, gray, THREE.SRGBColorSpace),
    );
    if (g.lineMat) g.lineMat.uniforms.uGray.value = gray * 0.9;
  };

  const spawnPlane = () => {
    for (let tries = 0; tries < 90; tries++) {
      const spec = planeCells();
      const cw = spec.cw;
      const ch = cw * 1.054;
      const sw = Math.max(0.6, cw * 0.045);
      const minx = Math.min(...spec.cells.map((c) => c[0]));
      const miny = Math.min(...spec.cells.map((c) => c[1]));
      const cols = Math.max(...spec.cells.map((c) => c[0])) - minx + 1;
      const rows = Math.max(...spec.cells.map((c) => c[1])) - miny + 1;
      const pw = cols * (cw - sw) + sw;
      const ph = rows * (ch - sw) + sw;
      const r = rng();
      let sx: number, sy: number, z: number, own: string;
      if (r < 0.62) {
        let c = pick(CLUSTERS);
        while (rng() > (CLUSTER_WEIGHT[c.id] ?? 1)) c = pick(CLUSTERS);
        const b = shifted(c.id, c.box);
        const edge = (rng() * 4) | 0;
        const t = random(0.1, 0.9);
        const push = random(-0.35, 0.55);
        sx =
          edge === 1
            ? b[2] + pw * push
            : edge === 3
              ? b[0] - pw * push
              : b[0] + (b[2] - b[0]) * t;
        sy =
          edge === 0
            ? b[1] - ph * push
            : edge === 2
              ? b[3] + ph * push
              : b[1] + (b[3] - b[1]) * t;
        // Mostly in front of the cluster (closer up, so larger), the rest tucked behind it.
        z = c.z + (rng() < 0.65 ? random(100, 360) : -random(100, 280));
        own = c.id;
      } else if (r < 0.66) {
        // Only a few peek from behind the card (the spec's 13%), to keep the middle calm.
        const b = HERO_BOX;
        const edge = (rng() * 4) | 0;
        const t = random(0.05, 0.95);
        sx =
          edge === 1
            ? b[2] + pw * random(-0.3, 0.4)
            : edge === 3
              ? b[0] - pw * random(-0.3, 0.4)
              : b[0] + (b[2] - b[0]) * t;
        sy =
          edge === 0
            ? b[1] - ph * random(-0.3, 0.4)
            : edge === 2
              ? b[3] + ph * random(-0.3, 0.4)
              : b[1] + (b[3] - b[1]) * t;
        z = -random(120, 340);
        own = "intro";
      } else {
        const [vx0, vy0, vx1, vy1] = visible();
        sx = random(vx0 + 30, vx1 - 30);
        sy = random(vy0 + 30, vy1 - 30);
        // Over half come close up, between the hero's depth and the room's front.
        z = rng() < 0.55 ? random(60, 300) : random(-900, 60);
        own = "free";
      }
      const bb: Box = [sx - pw / 2, sy - ph / 2, sx + pw / 2, sy + ph / 2];
      // A calm ring around the card: only the few planes peeking from behind it go there.
      if (own !== "intro" && overlaps(bb, CALM_ZONE)) continue;
      const pad = 0.28 * Math.max(pw, ph);
      const padded: Box = [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
      const vis = visible();
      if (
        bb[0] < vis[0] + 6 ||
        bb[1] < vis[1] + 6 ||
        bb[2] > vis[2] - 6 ||
        bb[3] > vis[3] - 6
      )
        continue;
      if (
        labelRects.some((l) => overlaps(padded, l)) ||
        keepClear.some((k) => overlaps(padded, k))
      )
        continue;
      if (z > -60 && overlaps(bb, CARD_ZONE)) continue;
      if (
        own === "free" &&
        CLUSTERS.some((c) => overlaps(bb, shifted(c.id, c.box)))
      )
        continue;
      const roomy: Box = [bb[0] - 10, bb[1] - 10, bb[2] + 10, bb[3] + 10];
      if (
        groups.some((og) => overlapFrac(roomy, boxOf(og)) > MAX_PLANE_OVERLAP)
      )
        continue;
      // Anything it does overlap (a plane, a photo) must sit at a clearly different depth.
      if (
        groups.some(
          (og) =>
            overlaps(bb, boxOf(og)) &&
            Math.abs((og.z ?? 0) - z) < MIN_DEPTH_GAP,
        ) ||
        photoRects.some(
          (ph) => overlaps(bb, ph.box) && Math.abs(ph.z - z) < MIN_DEPTH_GAP,
        )
      )
        continue;

      const cells = spec.cells.map(([x, y, f]) => ({
        x: (x - minx) * (cw - sw) + cw / 2 - pw / 2,
        y: -((y - miny) * (ch - sw) + ch / 2 - ph / 2),
        w: cw,
        h: ch,
        sw,
        base: f,
      }));
      const g = makeGroup(
        {
          id: `p${(Math.random() * 1e9) | 0}`,
          own,
          gen: true,
          cx: sx,
          cy: sy,
          w: pw,
          h: ph,
          zBase: z,
        },
        cells,
      );
      world.add(g.mesh);
      layoutGroup(g);
      shuffle([...g.sq]).forEach((s, i) =>
        later(
          () => {
            setOn(s, true);
            setFill(s, s.base);
          },
          i * random(18, 45),
        ),
      );
      later(() => popOff(g), random(2600, 7000));
      return;
    }
    later(spawnPlane, random(600, 1400));
  };
  const popOff = (g: Group) => {
    const order = shuffle([...g.sq]);
    order.forEach((s, i) => later(() => setOn(s, false), i * random(14, 32)));
    later(
      () => {
        disposeGroup(g);
        groups = groups.filter((x) => x !== g);
        squares = squares.filter((s) => s.g !== g);
        later(spawnPlane, random(150, 1300));
      },
      order.length * 32 + 60,
    );
  };

  /* Intro pop-in for the originals, ambient fill flips, the occasional group flicker. */
  const introOriginals = () => {
    groups
      .filter((g) => !g.gen)
      .forEach((g) =>
        g.sq.forEach((s) => {
          if (!popsOn) {
            setOn(s, true);
            setFill(s, s.base);
            g.lids.forEach((l) => (l.visible = true));
            return;
          }
          const t = random(0, 1500);
          later(() => {
            setOn(s, true);
            g.lids.forEach((l) => (l.visible = true));
          }, t);
          if (s.base) later(() => setFill(s, true), t + random(250, 900));
        }),
      );
  };
  let ambient: ReturnType<typeof setInterval> | undefined;
  const startAmbient = () => {
    ambient = setInterval(() => {
      if (document.hidden) return;
      const vis = squares.filter((s) => s.on);
      if (!vis.length) return;
      const filled = vis.filter((s) => s.filled);
      const empty = vis.filter((s) => !s.filled);
      const ratio = filled.length / vis.length;
      if (rng() < 0.5 + (ratio - 0.35) * 3 && filled.length)
        setFill(pick(filled), false);
      else if (empty.length) setFill(pick(empty), true);
    }, 120);
  };
  // (No random group blinking, spec §6b: Hannah found it read as a glitch.)

  /* ---------- hover sketch: random partial faces etched in lines (spec §6d) ---------- */
  const buildLines = (g: Group) => {
    const pos: number[] = [];
    const aT: number[] = [];
    const aStart: number[] = [];
    const aDur: number[] = [];
    let maxEnd = 0;
    g.sq.forEach((s) => {
      if (!s.on || rng() < 0.3) return;
      const L = s.x - s.w / 2;
      const R = s.x + s.w / 2;
      const T = s.y + s.h / 2;
      const B = s.y - s.h / 2;
      const dir = rng() < 0.28 ? 1 : -1;
      const d = Math.min(s.w, s.h) * random(0.55, 1.15) * dir;
      const C: Record<string, number[]> = {
        tl: [L, T],
        tr: [R, T],
        br: [R, B],
        bl: [L, B],
      };
      const FACES: Record<string, string[][]> = {
        t: [["tl"], ["tr"], ["tl", "tr"]],
        r: [["tr"], ["br"], ["tr", "br"]],
        b: [["br"], ["bl"], ["br", "bl"]],
        l: [["bl"], ["tl"], ["bl", "tl"]],
      };
      const want = new Map<string, string[]>();
      shuffle(["t", "r", "b", "l"])
        .slice(0, rng() < 0.6 ? 1 : 2)
        .forEach((f) => FACES[f].forEach((e) => want.set(e.join(), e)));
      if (rng() < 0.18)
        Object.values(FACES).forEach((f) => want.set(f[2].join(), f[2]));
      const t0 = random(0, 0.7);
      shuffle([...want.values()]).forEach((e, k) => {
        const a = e.length === 1 ? [...C[e[0]], 0] : [...C[e[0]], d];
        const b = e.length === 1 ? [...C[e[0]], d] : [...C[e[1]], d];
        const flip = rng() < 0.5;
        const st = t0 + k * random(0.05, 0.16) + random(0, 0.12);
        const du = random(0.28, 0.6);
        pos.push(...a, ...b);
        aT.push(flip ? 1 : 0, flip ? 0 : 1);
        aStart.push(st, st);
        aDur.push(du, du);
        maxEnd = Math.max(maxEnd, st + du);
      });
    });
    if (!pos.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aT", new THREE.Float32BufferAttribute(aT, 1));
    geo.setAttribute("aStart", new THREE.Float32BufferAttribute(aStart, 1));
    geo.setAttribute("aDur", new THREE.Float32BufferAttribute(aDur, 1));
    g.lineMat = new THREE.ShaderMaterial({
      vertexShader: LN_VS,
      fragmentShader: LN_FS,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uGray: { value: g.mat.uniforms.uGray.value * 0.9 },
      },
    });
    g.lines = new THREE.LineSegments(geo, g.lineMat);
    g.lines.frustumCulled = false;
    g.mesh.add(g.lines);
    g.lt = 0;
    g.ldir = 1;
    g.lmax = maxEnd;
  };
  const sketch = (g: Group, on: boolean) => {
    if (!!g.sketch === on) return;
    g.sketch = on;
    if (on) {
      killLines(g);
      buildLines(g);
    } else if (g.lines) g.ldir = -1;
  };

  /* ---------- hover + focus ---------- */
  let rayHover: ClusterId | null = null;
  let focusId: ClusterId | null = null;
  let labelHover: ClusterId | null = null;
  const ownedBy = (g: Group, id: ClusterId) =>
    g.own === id || g.own === `~${id}`;
  const setHover = (id: ClusterId | null) => {
    if (id === hoverId) return;
    const prev = hoverId;
    hoverId = id;
    if (prev)
      groups.filter((g) => ownedBy(g, prev)).forEach((g) => sketch(g, false));
    if (id)
      groups.filter((g) => ownedBy(g, id)).forEach((g) => sketch(g, true));
    layoutClusters();
  };

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let pX = -1e4;
  let pY = -1e4;
  let pointerDirty = false;
  let lastMove = -1e9;
  /** A pointer event's position on the stage, in px, and as normalized device coordinates. */
  const onStage = (e: PointerEvent | MouseEvent) => {
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return {
      x,
      y,
      ndc: new THREE.Vector2((x / vw) * 2 - 1, -((y / vh) * 2 - 1)),
    };
  };
  const onMove = (e: PointerEvent) => {
    const p = onStage(e);
    // In frame px.
    pX = (p.x - ox) / fitF;
    pY = (p.y - oy) / fitF;
    ndc.copy(p.ndc);
    pointerDirty = true;
    lastMove = performance.now();
  };
  // Raycast at the click itself, not at last frame's hover.
  const onClick = (e: MouseEvent) => {
    raycaster.setFromCamera(onStage(e).ndc, camera);
    const hit = raycaster.intersectObjects(photoMeshes, false)[0];
    if (hit) onSelect(hit.object.userData.cluster, hit.object.userData.key);
  };
  window.addEventListener("pointermove", onMove);
  canvas.addEventListener("click", onClick);

  const tmpV = new THREE.Vector3();
  const projectPx = (v: THREE.Vector3) => {
    tmpV.copy(v).project(camera);
    // Stage px → frame px.
    return [
      (((tmpV.x + 1) / 2) * vw - ox) / fitF,
      (((1 - tmpV.y) / 2) * vh - oy) / fitF,
    ];
  };
  const corner = new THREE.Vector3();
  const proximity = () => {
    groups.forEach((g) => {
      if (hoverId && ownedBy(g, hoverId)) return;
      let x0 = 1e9;
      let y0 = 1e9;
      let x1 = -1e9;
      let y1 = -1e9;
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        corner.set((sx * g.w) / 2, (sy * g.h) / 2, 0);
        g.mesh.localToWorld(corner);
        const [px, py] = projectPx(corner);
        x0 = Math.min(x0, px);
        y0 = Math.min(y0, py);
        x1 = Math.max(x1, px);
        y1 = Math.max(y1, py);
      }
      const m = 26;
      sketch(g, pX > x0 - m && pX < x1 + m && pY > y0 - m && pY < y1 + m);
    });
  };

  /* ---------- build ---------- */
  const heroAnchor = new THREE.Vector3(
    (HERO_BOX[0] + HERO_BOX[2]) / 2 - CX,
    -((HERO_BOX[1] + HERO_BOX[3]) / 2 - CY),
    0,
  );
  spreadReady = true;
  fit();
  addOriginalSquares();
  groups.forEach(layoutGroup);
  introOriginals();
  if (popsOn) {
    startAmbient();
    for (let i = 0; i < PLANES_LIVE; i++) later(spawnPlane, random(200, 2200));
  }
  const resize = new ResizeObserver(fit);
  resize.observe(stage);

  /* ---------- frame loop ---------- */
  let rx = 0;
  let ry = 0;
  let last = performance.now();
  let raf = 0;
  const anchor = new THREE.Vector3();
  const tick = (now: number) => {
    // Settled: a few frames in a row on time after the heavy start.
    if (settledAt === Infinity) {
      smoothFrames = now - last < 40 ? smoothFrames + 1 : 0;
      // (On a device that never runs that smoothly, it starts anyway after SETTLE_MAX ms.)
      if (smoothFrames >= SETTLE_FRAMES || now - builtAt > SETTLE_MAX) {
        settledAt = now;
        o.onSettled?.();
      }
    }
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    let tx = 0;
    let ty = 0;
    if (motionOn) {
      // Follows the mouse only; no idle drift. Until the mouse first moves, the view stays straight on.
      if (lastMove > 0) {
        ty = (clamp(pX / FW, 0, 1) - 0.5) * SWING_Y;
        tx = -(clamp(pY / FH, 0, 1) - 0.5) * SWING_X;
      }
    }
    // Emphasis: turn toward the open card's cluster and dolly in (eased like the mouse turn).
    if (motionOn && focusId) {
      const f = clusters[focusId];
      ty += ((f.cx + shift[focusId].x - CX) / CX) * FOCUS_TURN_Y;
      tx -= ((f.cy + shift[focusId].y - CY) / CY) * FOCUS_TURN_X;
    }
    rx += (tx - rx) * 0.06;
    ry += (ty - ry) * 0.06;
    const camZ = P - (motionOn && focusId ? FOCUS_DOLLY : 0);
    if (Math.abs(camera.position.z - camZ) > 0.01) {
      camera.position.z += (camZ - camera.position.z) * 0.06;
      camera.updateMatrixWorld();
    }
    world.rotation.set((-rx * Math.PI) / 180, (ry * Math.PI) / 180, 0);
    world.updateMatrixWorld(true);

    if (pointerDirty) {
      pointerDirty = false;
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(photoMeshes, false)[0];
      rayHover = hit ? hit.object.userData.cluster : null;
      canvas.style.cursor = rayHover ? "pointer" : "";
      proximity();
    }
    setHover(labelHover || rayHover);

    for (const id of ids) {
      const c = clusters[id];
      const focus = hoverId === id;
      const e = Math.min(1, dt * 6);
      const dim = focusId && focusId !== id ? FOCUS_DIM : 1;
      const lit = focus || focusId === id;
      c.bright += ((lit ? 1 : c.baseBright * dim) - c.bright) * e;
      c.photos.forEach((m) => {
        // The opening: revealed outward from a line down its middle (never squashed).
        const r = revealOf(m, now);
        m.visible = r > 0;
        m.material.uniforms.uReveal.value = Math.max(r, 0.004);
        m.material.uniforms.uBright.value = c.bright;
      });
      const pt = (now - c.pulse) / 300;
      const pulse = pt >= 0 && pt < 1 ? Math.sin(pt * Math.PI) * 0.035 : 0;
      c.group.scale.setScalar(c.k * (1 + pulse));
    }
    world.updateMatrixWorld(true);

    groups.forEach((g) => {
      if (g.dirty) {
        g.mesh.geometry.attributes.aOn.needsUpdate = true;
        g.mesh.geometry.attributes.aFill.needsUpdate = true;
        g.dirty = false;
      }
      if (g.lines && g.lineMat) {
        g.lt =
          (g.lt ?? 0) + ((g.ldir ?? 1) > 0 ? dt : -dt * ((g.lmax ?? 0) / 0.22));
        if ((g.ldir ?? 1) < 0 && g.lt <= 0) killLines(g);
        else g.lineMat.uniforms.uTime.value = g.lt;
      }
    });

    // The DOM overlay follows the 3D scene.
    for (const id of ids) {
      const c = clusters[id];
      anchor.copy(c.labAnchor);
      c.group.localToWorld(anchor);
      const [x, y] = projectPx(anchor);
      const s = (P / (camera.position.z - anchor.z)) * c.k;
      // Labels sit on the stage unscaled, sized by --k instead: the glass behind them reads their layout size.
      const el = labels[id];
      el.style.transform = `translate(${(ox + x * fitF).toFixed(2)}px, ${(oy + y * fitF).toFixed(2)}px)`;
      el.style.setProperty("--k", (s * fitF).toFixed(4));
    }
    for (const v of videoAnchors) {
      const el = o.videoButtons?.[v.key];
      if (!el) continue;
      // Its sound button arrives once the video has opened.
      el.style.opacity = v.mesh && revealOf(v.mesh, now) < 1 ? "0" : "";
      anchor.copy(v.at);
      clusters[v.id].group.localToWorld(anchor);
      const [x, y] = projectPx(anchor);
      el.style.transform = `translate(${(ox + x * fitF).toFixed(2)}px, ${(oy + y * fitF).toFixed(2)}px)`;
    }
    anchor.copy(heroAnchor);
    world.localToWorld(anchor);
    {
      const [x, y] = projectPx(anchor);
      const s = (P / (camera.position.z - anchor.z)) * CARD_SCALE;
      cardPos.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${s.toFixed(4)})`;
    }

    renderer.render(scene, camera);
    o.afterRender?.();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return {
    setFocus: (id) => {
      focusId = id;
    },
    setAudible: (key) => {
      for (const [k, v] of Object.entries(videoByKey)) {
        v.muted = k !== key;
        // Unmuting is a user gesture: it may also start a video the browser held back.
        if (k === key) v.play().catch(() => {});
      }
    },
    setLabelHover: (id) => {
      labelHover = id;
    },
    videoTime: (src) => {
      for (const [k, v] of Object.entries(videoByKey))
        if (VIDEOS[k as ImageKey] === src && v.readyState > 0)
          return v.currentTime;
      return null;
    },
    pulse: (id) => {
      clusters[id].pulse = performance.now();
    },
    dispose: () => {
      epoch++;
      timers.forEach(clearTimeout);
      clearInterval(ambient);
      cancelAnimationFrame(raf);
      resize.disconnect();
      window.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("click", onClick);
      groups.forEach(disposeGroup);
      groups = [];
      squares = [];
      photoMeshes.forEach((m) => {
        m.geometry.dispose();
        m.material.dispose();
      });
      textures.forEach((t) => t.dispose());
      videos.forEach((v) => {
        v.pause();
        v.removeAttribute("src");
        v.load();
      });
      unitQuad.dispose();
      roomGeo.dispose();
      roomMat.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
