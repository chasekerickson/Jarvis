// Shows a 3D model as a spinning blue hologram (outline only, no colours),
// or as the full-colour model. Black is see-through on the glasses.

import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';

export type HologramMode = 'wire' | 'color';

export interface Hologram {
  setMode(mode: HologramMode): void;
  /** Turn the model to an angle (radians); it keeps spinning slowly from there. */
  setAngle(angle: number): void;
  nudge(delta: number): void;
  /** Turn the slow automatic spin on or off. */
  setSpinning(on: boolean): void;
  /** Turn by hand (a pinch-and-drag): sideways spins, up/down tilts. Values in radians. */
  drag(spin: number, tilt: number): void;
  /** Move closer (positive) or further away (negative), in steps. */
  zoom(steps: number): void;
  dispose(): void;
}

const CYAN = 0x4fd8ff;
/** How finely the hologram outline follows the shape (higher = more lines). */
const GRID_CELLS = 34;
const MAX_TILT = 0.9;
const ZOOM_STEP = 1.2;
const MIN_DISTANCE = 2.6;
const MAX_DISTANCE = 9;
const SPIN_PER_SECOND = 0.45;
/** After you turn it by hand, it waits this long before spinning again. */
const HOLD_AFTER_TOUCH_MS = 2500;

/** Merges every mesh into one list of triangles in a shared space. */
function collectTriangles(root: THREE.Object3D): {
  positions: number[];
  box: THREE.Box3;
} {
  const positions: number[] = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geo: THREE.BufferGeometry = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const index = geo.getIndex();
    const count = index ? index.count : pos.count;
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(obj.matrixWorld);
      positions.push(v.x, v.y, v.z);
    }
  });
  const box = new THREE.Box3();
  for (let i = 0; i < positions.length; i += 3)
    box.expandByPoint(v.set(positions[i], positions[i + 1], positions[i + 2]));
  return {positions, box};
}

/**
 * Builds the hologram outline: the model is simplified onto a grid so only the
 * general shape remains, then every edge between grid points becomes a glowing line.
 */
function buildOutline(
  positions: number[],
  box: THREE.Box3,
): {lines: THREE.BufferGeometry; shell: THREE.BufferGeometry} {
  const size = box.getSize(new THREE.Vector3());
  const cell = Math.max(size.x, size.y, size.z) / GRID_CELLS || 1;
  const cellOf = new Map<string, number>();
  const sums: number[] = [];
  const counts: number[] = [];
  const corner: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const k = `${Math.floor((positions[i] - box.min.x) / cell)},${Math.floor((positions[i + 1] - box.min.y) / cell)},${Math.floor((positions[i + 2] - box.min.z) / cell)}`;
    let id = cellOf.get(k);
    if (id === undefined) {
      id = counts.length;
      cellOf.set(k, id);
      sums.push(0, 0, 0);
      counts.push(0);
    }
    sums[id * 3] += positions[i];
    sums[id * 3 + 1] += positions[i + 1];
    sums[id * 3 + 2] += positions[i + 2];
    counts[id]++;
    corner.push(id);
  }
  const points = sums.map((s, i) => s / counts[Math.floor(i / 3)]);
  const edges = new Set<number>();
  const n = counts.length;
  const tri: number[] = [];
  for (let t = 0; t + 2 < corner.length; t += 3) {
    const [a, b, c] = [corner[t], corner[t + 1], corner[t + 2]];
    if (a === b || b === c || a === c) continue;
    tri.push(a, b, c);
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      edges.add(Math.min(p, q) * n + Math.max(p, q));
  }
  const linePos = new Float32Array(edges.size * 6);
  let o = 0;
  for (const e of edges) {
    for (const id of [Math.floor(e / n), e % n]) {
      linePos[o++] = points[id * 3];
      linePos[o++] = points[id * 3 + 1];
      linePos[o++] = points[id * 3 + 2];
    }
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
  shell.setIndex(tri);
  shell.computeVertexNormals();
  return {lines, shell};
}

/** A soft glow that is brightest at the model's edges, like light through glass. */
function rimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {color: {value: new THREE.Color(CYAN)}},
    vertexShader: `varying float rim;
      void main() {
        vec3 n = normalize(normalMatrix * normal);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        rim = pow(1.0 - abs(dot(n, normalize(-p.xyz))), 2.0);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `uniform vec3 color; varying float rim;
      void main() { gl_FragColor = vec4(color * (0.06 + rim * 0.5), 1.0); }`,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export async function createHologram(host: HTMLElement, glb: Blob): Promise<Hologram> {
  const gltf = await new GLTFLoader().parseAsync(await glb.arrayBuffer(), '');
  const model = gltf.scene;
  const {positions, box} = collectTriangles(model);
  if (!positions.length) throw new Error('The 3D file has no shape in it.');

  // Centre the model and make it a standard size.
  const centre = box.getCenter(new THREE.Vector3());
  const scale = 2 / (Math.max(...box.getSize(new THREE.Vector3()).toArray()) || 1);
  const fit = (obj: THREE.Object3D) => {
    obj.position.copy(centre).multiplyScalar(-scale);
    obj.scale.setScalar(scale);
  };

  const {lines, shell} = buildOutline(positions, box);
  const wire = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({
    color: CYAN,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  wire.add(new THREE.LineSegments(lines, lineMat), new THREE.Mesh(shell, rimMaterial()));
  const wireHolder = new THREE.Group();
  wireHolder.add(wire);
  fit(wire);

  const colorHolder = new THREE.Group();
  colorHolder.add(model);
  model.position.sub(centre);
  colorHolder.scale.setScalar(scale);

  // A faint ring the hologram "stands" on.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.0, 64),
    new THREE.MeshBasicMaterial({
      color: CYAN,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -1.08;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.Fog(0x000000, 4.2, 7);
  const spinner = new THREE.Group();
  spinner.add(wireHolder, colorHolder);
  // Tilting leans the model (and its ring) towards or away from you.
  const tilter = new THREE.Group();
  tilter.add(spinner, ring);
  scene.add(tilter);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(2, 3, 4);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
  const BASE_DISTANCE = 5.4;
  let distance = BASE_DISTANCE;
  const placeCamera = () => {
    camera.position.set(0, (0.6 * distance) / BASE_DISTANCE, distance);
    camera.lookAt(0, 0, 0);
  };
  placeCamera();

  const renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(host);

  let mode: HologramMode = 'wire';
  const applyMode = () => {
    wireHolder.visible = mode === 'wire';
    colorHolder.visible = mode === 'color';
    ring.visible = mode === 'wire';
    scene.fog = mode === 'wire' ? new THREE.Fog(0x000000, distance - 1.2, distance + 1.6) : null;
  };
  applyMode();

  let heldUntil = 0;
  let spinning = true;
  let turnTo: number | null = null;
  let last = performance.now();
  let frame = 0;
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (turnTo !== null) {
      // Ease towards a requested angle (voice "turn left" / "show me the back").
      const gap = turnTo - spinner.rotation.y;
      spinner.rotation.y += gap * Math.min(1, dt * 5);
      if (Math.abs(gap) < 0.01) turnTo = null;
    } else if (spinning && now > heldUntil) spinner.rotation.y += SPIN_PER_SECOND * dt;
    // A gentle flicker, as holograms do.
    lineMat.opacity = 0.75 + 0.1 * Math.sin(now / 90) * Math.sin(now / 370);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  // Drag to spin (phone).
  let dragX: number | null = null;
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => {
    dragX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragX === null) return;
    spinner.rotation.y += (e.clientX - dragX) * 0.01;
    dragX = e.clientX;
    heldUntil = performance.now() + HOLD_AFTER_TOUCH_MS;
  });
  const endDrag = () => (dragX = null);
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  return {
    setMode(next) {
      mode = next;
      applyMode();
    },
    setAngle(angle) {
      spinner.rotation.y = angle;
      heldUntil = performance.now() + HOLD_AFTER_TOUCH_MS;
    },
    setSpinning(on) {
      spinning = on;
    },
    drag(spin, tilt) {
      turnTo = null;
      spinner.rotation.y += spin;
      tilter.rotation.x = Math.max(-MAX_TILT, Math.min(MAX_TILT, tilter.rotation.x + tilt));
      heldUntil = performance.now() + HOLD_AFTER_TOUCH_MS;
    },
    zoom(steps) {
      distance = Math.max(MIN_DISTANCE, Math.min(MAX_DISTANCE, distance * Math.pow(ZOOM_STEP, -steps)));
      placeCamera();
      // Keep the depth fade in step with the new distance.
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = distance - 1.2;
        scene.fog.far = distance + 1.6;
      }
    },
    nudge(delta) {
      turnTo = (turnTo ?? spinner.rotation.y) + delta;
      heldUntil = performance.now() + HOLD_AFTER_TOUCH_MS;
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.dispose();
      lines.dispose();
      shell.dispose();
      canvas.remove();
    },
  };
}
