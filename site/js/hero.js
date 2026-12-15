// 3D hero: a satellite made of three.js primitives over a starfield.
// A sensor cone shows a field of view (FOV) that loops 60 deg -> 75 deg -> 60 deg,
// illustrating a supplier changing a sensor parameter. It is an illustration, not data.
//
// three.js is vendored in /vendor (MIT, version 0.160.0); nothing is loaded from a CDN.

import * as THREE from "../vendor/three.module.min.js";

const FOV_A = 60; // degrees before the supplier change
const FOV_B = 75; // degrees after
const CONE_LENGTH = 3.4;

// Loop timing in seconds: hold at 60, widen, hold at 75, narrow back.
const T_HOLD_A = 2.6, T_WIDEN = 1.6, T_HOLD_B = 3.2, T_NARROW = 1.6;
const T_LOOP = T_HOLD_A + T_WIDEN + T_HOLD_B + T_NARROW;

const smooth = (x) => x * x * (3 - 2 * x); // ease in/out for 0..1

/** Returns the current FOV in degrees for a time t (seconds) in the loop. */
function fovAt(t) {
  const x = t % T_LOOP;
  if (x < T_HOLD_A) return FOV_A;
  if (x < T_HOLD_A + T_WIDEN) return FOV_A + (FOV_B - FOV_A) * smooth((x - T_HOLD_A) / T_WIDEN);
  if (x < T_HOLD_A + T_WIDEN + T_HOLD_B) return FOV_B;
  return FOV_B - (FOV_B - FOV_A) * smooth((x - T_HOLD_A - T_WIDEN - T_HOLD_B) / T_NARROW);
}

/** A small canvas texture that looks like a grid of solar cells. */
function solarTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  g.fillStyle = "#12326b";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "#5a8fd8";
  g.lineWidth = 2;
  for (let i = 0; i <= 128; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStars(count) {
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    // Random point on a big sphere shell so stars surround the satellite.
    const r = 30 + Math.random() * 30;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    pos[i * 3 + 2] = r * Math.cos(phi);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.18, sizeAttenuation: true, transparent: true, opacity: 0.85 });
  return new THREE.Points(geo, mat);
}

function buildSatellite() {
  const sat = new THREE.Group();

  // Body
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 1.2, 1.8),
    new THREE.MeshStandardMaterial({ color: 0xaab4c4, metalness: 0.6, roughness: 0.4 })
  );
  sat.add(body);

  // Gold foil band around the middle, a purely cosmetic detail.
  const band = new THREE.Mesh(
    new THREE.BoxGeometry(1.24, 1.24, 0.35),
    new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.8, roughness: 0.35 })
  );
  band.position.z = -0.35;
  sat.add(band);

  // Two solar panels on booms.
  const panelTex = solarTexture();
  const panelMat = new THREE.MeshStandardMaterial({ map: panelTex, metalness: 0.3, roughness: 0.5 });
  const boomMat = new THREE.MeshStandardMaterial({ color: 0x7d8797, metalness: 0.7, roughness: 0.4 });
  for (const side of [-1, 1]) {
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 12), boomMat);
    boom.rotation.z = Math.PI / 2;
    boom.position.x = side * 1.05;
    sat.add(boom);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.05, 1.3), panelMat);
    panel.position.x = side * 2.4;
    sat.add(panel);
  }

  // Sensor housing on the +z face; the cone opens along +z.
  const sensor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.38, 0.4, 24),
    new THREE.MeshStandardMaterial({ color: 0x2b3345, metalness: 0.5, roughness: 0.5 })
  );
  sensor.rotation.x = Math.PI / 2;
  sensor.position.z = 1.1;
  sat.add(sensor);

  // Small antenna dish at the back, cosmetic.
  const dish = new THREE.Mesh(
    new THREE.ConeGeometry(0.4, 0.25, 24, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xdfe6f0, side: THREE.DoubleSide, metalness: 0.4, roughness: 0.4 })
  );
  dish.rotation.x = -Math.PI / 2;
  dish.position.set(0, 0.45, -1.15);
  sat.add(dish);

  return sat;
}

/** The FOV cone: apex at the sensor tip, opening along +z. Scaled in x/y to change the angle. */
function buildFovCone() {
  const group = new THREE.Group();
  group.position.z = 1.3; // sensor tip

  const radiusAtA = Math.tan((FOV_A / 2) * Math.PI / 180) * CONE_LENGTH;
  const geo = new THREE.ConeGeometry(radiusAtA, CONE_LENGTH, 56, 1, true);
  geo.translate(0, -CONE_LENGTH / 2, 0); // apex to origin, base at y = -L
  geo.rotateX(-Math.PI / 2);             // now the base is at z = +L
  const mat = new THREE.MeshBasicMaterial({
    color: 0x5fd3ff, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false,
  });
  const cone = new THREE.Mesh(geo, mat);
  group.add(cone);

  // A bright rim at the far end makes the opening angle easy to read.
  const rimPts = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    rimPts.push(new THREE.Vector3(Math.cos(a) * radiusAtA, Math.sin(a) * radiusAtA, CONE_LENGTH));
  }
  const rimMat = new THREE.LineBasicMaterial({ color: 0x5fd3ff });
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(rimPts), rimMat));

  return { group, mat, rimMat, radiusAtA };
}

/** A dim fixed ring at the original 60 deg opening so the change stays visible. */
function buildBaselineRing(radiusAtA) {
  const pts = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radiusAtA, Math.sin(a) * radiusAtA, 1.3 + CONE_LENGTH));
  }
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xa9b6c8, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.7 })
  );
}

/**
 * Builds the scene inside `stage` (a figure containing the canvas) and starts rendering.
 * Throws when WebGL is not available; the caller keeps the static fallback in that case.
 */
export function startHero(stage) {
  const canvas = stage.querySelector("canvas");
  const readout = document.getElementById("fov-value");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  } catch (e) {
    throw new Error("WebGL is not available");
  }
  // Software rendering (no GPU) would burn the CPU and make the page janky, so keep the static image.
  // Add ?force3d to the URL to override this when testing.
  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
  if (/swiftshader|llvmpipe|software/i.test(gpuName) && !location.search.includes("force3d")) {
    renderer.dispose();
    throw new Error("software WebGL renderer, keeping the static image");
  }
  const small = window.matchMedia("(max-width: 700px)").matches;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 600 / 440, 0.1, 200);

  scene.add(new THREE.AmbientLight(0x8aa0c8, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(5, 6, 4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x5fd3ff, 0.8);
  rim.position.set(-5, -2, -4);
  scene.add(rim);

  scene.add(makeStars(small ? 500 : 1200));

  const rig = new THREE.Group(); // everything that rotates together
  rig.rotation.x = 0.18;
  const sat = buildSatellite();
  const fov = buildFovCone();
  const ring = buildBaselineRing(fov.radiusAtA);
  ring.computeLineDistances();
  rig.add(sat, fov.group, ring);
  rig.position.z = -1.2; // centre the satellite plus cone in view
  scene.add(rig);

  function resize() {
    const w = canvas.parentElement.clientWidth, h = canvas.parentElement.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // On a narrow (portrait) stage, back the camera off so the panels are not cut off.
    const dist = camera.aspect < 1.2 ? 17 : 14.5;
    camera.position.set(dist * 0.42, dist * 0.3, dist * 0.82);
    camera.lookAt(0, -1.1, 0.4); // aim a little low so the whole cone stays in view
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas.parentElement);
  resize();

  const baseColor = new THREE.Color(0x5fd3ff);
  const changedColor = new THREE.Color(0xffb454);
  const tmp = new THREE.Color();
  const baseTan = Math.tan((FOV_A / 2) * Math.PI / 180);

  let shownDeg = -1;
  function applyFov(deg) {
    const k = Math.tan((deg / 2) * Math.PI / 180) / baseTan; // lateral scale versus the 60 deg cone
    fov.group.scale.set(k, k, 1);
    // Colour goes from cyan (baseline) to amber (changed) as the angle grows.
    tmp.copy(baseColor).lerp(changedColor, (deg - FOV_A) / (FOV_B - FOV_A));
    fov.mat.color.copy(tmp);
    fov.rimMat.color.copy(tmp);
    const rounded = Math.round(deg);
    if (rounded !== shownDeg) { // touch the DOM only when the number changes
      shownDeg = rounded;
      readout.textContent = rounded + "°";
      readout.classList.toggle("is-changed", rounded > FOV_A);
    }
  }

  let visible = true;
  new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; }).observe(stage);

  const clock = new THREE.Clock();
  let t = 0;
  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden) { clock.getDelta(); return; } // pause when off-screen
    const dt = Math.min(clock.getDelta(), 0.1);
    t += dt;
    rig.rotation.y += dt * 0.16; // slow rotation
    applyFov(fovAt(t));
    renderer.render(scene, camera);
  }

  applyFov(FOV_A);
  renderer.render(scene, camera);
  stage.classList.add("is-3d"); // hides the static image, shows the canvas
  frame();
}
