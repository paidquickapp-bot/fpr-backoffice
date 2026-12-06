// Free Property Review: a small 3D house that "gets fixed up" as visitors read the How It Works steps.
// Bundled with esbuild into src/site/assets/house3d.js (Three.js tree-shaken, no outside requests).
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, BoxGeometry, CylinderGeometry, ConeGeometry,
  CircleGeometry, ExtrudeGeometry, Shape, MeshStandardMaterial, HemisphereLight, DirectionalLight,
  Color, SRGBColorSpace, ACESFilmicToneMapping
} from 'three';

const C = {
  navy: '#15273E', navy2: '#1C3350', gold: '#D5A13C', cream: '#F6EFE4', white: '#FFFFFF',
  grass: '#5E8C4A', sand: '#E8D9BC', trunk: '#8A6A43', leaf: '#3F7A45',
  // "before" colors
  wallOld: '#8E9399', roofOld: '#4A4E54', doorOld: '#6B6157', lawnOld: '#8C7B5A', trimOld: '#A3A7AC', board: '#7A5A3A', glassOld: '#2B2F35'
};

export function mount(host) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch (e) { return null; }
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.appendChild(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(9.6, 6.2, 11.2);
  camera.lookAt(0, 1.15, 0);

  scene.add(new HemisphereLight('#fff6e6', '#2a3a52', 1.6));
  const sun = new DirectionalLight('#ffffff', 2.2);
  sun.position.set(5, 9, 6);
  scene.add(sun);

  const mat = (color, extra = {}) => new MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...extra });
  // Materials whose color moves from "before" to "after"
  const wall = mat(C.wallOld), roof = mat(C.roofOld), door = mat(C.doorOld), lawn = mat(C.lawnOld), trim = mat(C.trimOld);
  const glass = mat(C.glassOld, { emissive: new Color(C.gold), emissiveIntensity: 0, roughness: 0.3 });
  const boardMat = mat(C.board);
  const fades = [
    [wall, C.wallOld, C.cream], [roof, C.roofOld, C.navy], [door, C.doorOld, C.gold],
    [lawn, C.lawnOld, C.grass], [trim, C.trimOld, C.white], [glass, C.glassOld, '#2E2A22']
  ].map(([m, a, b]) => ({ m, a: new Color(a), b: new Color(b) }));

  const house = new Group();
  scene.add(house);

  // ground
  const ground = new Mesh(new CircleGeometry(4.2, 48), lawn);
  ground.rotation.x = -Math.PI / 2;
  house.add(ground);
  const path = new Mesh(new BoxGeometry(0.9, 0.02, 2.1), mat(C.sand));
  path.position.set(0, 0.01, 2.55);
  house.add(path);

  // body
  const body = new Mesh(new BoxGeometry(3.4, 1.9, 2.6), wall);
  body.position.y = 0.95 + 0.12;
  house.add(body);
  const base = new Mesh(new BoxGeometry(3.6, 0.24, 2.8), trim);
  base.position.y = 0.12;
  house.add(base);

  // gable roof (extruded triangle)
  const tri = new Shape();
  tri.moveTo(-1.95, 0); tri.lineTo(1.95, 0); tri.lineTo(0, 1.35); tri.lineTo(-1.95, 0);
  const roofGeo = new ExtrudeGeometry(tri, { depth: 3.0, bevelEnabled: false });
  roofGeo.translate(0, 0, -1.5);
  const roofMesh = new Mesh(roofGeo, roof);
  roofMesh.position.y = 2.02;
  house.add(roofMesh);
  const chimney = new Mesh(new BoxGeometry(0.36, 0.8, 0.36), trim);
  chimney.position.set(0.95, 2.75, -0.5);
  house.add(chimney);

  // door + porch
  const doorMesh = new Mesh(new BoxGeometry(0.62, 1.12, 0.06), door);
  doorMesh.position.set(0, 0.24 + 0.56, 1.31);
  house.add(doorMesh);
  const knob = new Mesh(new BoxGeometry(0.06, 0.06, 0.04), mat(C.navy));
  knob.position.set(0.2, 0.8, 1.35);
  house.add(knob);
  const step = new Mesh(new BoxGeometry(1.0, 0.12, 0.5), trim);
  step.position.set(0, 0.06, 1.55);
  house.add(step);
  const awning = new Mesh(new BoxGeometry(1.1, 0.07, 0.45), roof);
  awning.position.set(0, 1.5, 1.45);
  house.add(awning);

  // windows (front + sides) with boards that come off
  const boards = [];
  const addWindow = (x, y, z, ry) => {
    const g = new Group();
    g.position.set(x, y, z); g.rotation.y = ry;
    const frame = new Mesh(new BoxGeometry(0.74, 0.74, 0.05), trim);
    const pane = new Mesh(new BoxGeometry(0.6, 0.6, 0.06), glass);
    pane.position.z = 0.01;
    const bar1 = new Mesh(new BoxGeometry(0.04, 0.6, 0.07), trim);
    const bar2 = new Mesh(new BoxGeometry(0.6, 0.04, 0.07), trim);
    g.add(frame, pane, bar1, bar2);
    for (const [r, dy] of [[0.35, 0.12], [-0.3, -0.14]]) {
      const b = new Mesh(new BoxGeometry(0.9, 0.13, 0.05), boardMat);
      b.position.set(0, dy, 0.07); b.rotation.z = r;
      g.add(b); boards.push(b);
    }
    house.add(g);
  };
  addWindow(-1.05, 1.15, 1.31, 0);
  addWindow(1.05, 1.15, 1.31, 0);
  addWindow(1.71, 1.15, 0.45, Math.PI / 2);
  addWindow(1.71, 1.15, -0.65, Math.PI / 2);
  addWindow(-1.71, 1.15, 0.0, -Math.PI / 2);

  // palm tree (grows in when the house is fixed)
  const palm = new Group();
  palm.position.set(-2.55, 0, 1.35);
  const trunkMat = mat(C.trunk), leafMat = mat(C.leaf);
  for (let i = 0; i < 6; i++) {
    const seg = new Mesh(new CylinderGeometry(0.1 - i * 0.008, 0.12 - i * 0.008, 0.42, 8), trunkMat);
    seg.position.set(Math.sin(i * 0.35) * 0.12, 0.21 + i * 0.4, 0);
    palm.add(seg);
  }
  for (let i = 0; i < 6; i++) {
    const leaf = new Mesh(new ConeGeometry(0.16, 1.3, 4), leafMat);
    leaf.position.set(0.12, 2.45, 0);
    leaf.rotation.set(0, (i / 6) * Math.PI * 2, 1.25);
    leaf.translateY(0.55);
    palm.add(leaf);
  }
  house.add(palm);

  // small hedge balls
  const hedges = [];
  for (const x of [-1.0, 1.0]) {
    const h = new Mesh(new CylinderGeometry(0.32, 0.36, 0.42, 10), leafMat);
    h.position.set(x, 0.21, 1.7);
    house.add(h); hedges.push(h);
  }

  // ---------- state ----------
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let target = reduce ? 1 : 0, progress = target, angle = -0.45, visible = true, raf = 0, last = 0;

  function apply(p) {
    for (const f of fades) f.m.color.copy(f.a).lerp(f.b, p);
    glass.emissiveIntensity = 0.55 * Math.max(0, (p - 0.55) / 0.45);
    for (const b of boards) { const s = Math.max(0, 1 - p * 1.8); b.scale.set(s, s, s); b.visible = s > 0.02; }
    const g = Math.max(0, (p - 0.35) / 0.65);
    palm.scale.setScalar(0.001 + g); hedges.forEach(h => h.scale.setScalar(0.001 + g));
  }

  function size() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function frame(t) {
    raf = 0;
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    progress += (target - progress) * Math.min(1, dt * 2.2);
    if (!reduce) angle += dt * 0.22;
    house.rotation.y = angle;
    apply(progress);
    renderer.render(scene, camera);
    if (visible && (!reduce || Math.abs(target - progress) > 0.002)) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } };

  // drag to turn
  let dragX = null;
  canvas.addEventListener('pointerdown', e => { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (dragX == null) return; angle += (e.clientX - dragX) * 0.01; dragX = e.clientX; kick(); });
  const end = () => { dragX = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end); canvas.addEventListener('lostpointercapture', end);

  new ResizeObserver(() => { size(); kick(); }).observe(host);
  new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) kick(); }).observe(host);
  size(); apply(progress); kick();
  host.classList.add('ready');

  return { set(p) { target = Math.max(0, Math.min(1, p)); kick(); } };
}
