// The 3D clause map: 22 clauses as machined segments of a dial, grouped into the seven arcs of
// ISO 9001 clauses 4–10. Every segment is one clause: its colour is the assessed status, its
// height grows with the number of distinct sources filed against it. Nothing here is decorative.
// Loaded lazily, and only when WebGL exists; the 2D SVG map underneath stays as the fallback.
import * as THREE from "./vendor/three.module.min.js";

const TAU = Math.PI * 2;
const R_IN0 = 1.42, R_IN1 = 2.08, R_OUT0 = 2.2, R_OUT1 = 3.0;
const IDLE_SPIN = 0.02; // rad/s
const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function webglAvailable() {
  if (new URLSearchParams(location.search).get("webgl") === "0") return false;
  try {
    const c = document.createElement("canvas");
    return Boolean(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl")));
  } catch {
    return false;
  }
}

function sector(r0, r1, a0, a1, h) {
  // a0..a1 are clockwise from 12 o'clock, like the 2D map; the shape plane is counter-clockwise from +x.
  const t0 = Math.PI / 2 - a1, t1 = Math.PI / 2 - a0;
  const sh = new THREE.Shape();
  sh.absarc(0, 0, r1, t0, t1, false);
  sh.absarc(0, 0, r0, t1, t0, true);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 2, curveSegments: 10 });
  g.rotateX(-Math.PI / 2); // lie flat, extrude upward
  return g;
}

function labelSprite(text, sub) {
  const c = document.createElement("canvas");
  c.width = 160;
  c.height = 96;
  const g = c.getContext("2d");
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `600 ${sub ? 40 : 44}px "Geist Mono", ui-monospace, Menlo, monospace`;
  g.fillStyle = "rgba(255,255,255,.96)";
  g.shadowColor = "rgba(0,0,0,.9)";
  g.shadowBlur = 8;
  g.fillText(text, 80, sub ? 34 : 48);
  if (sub) {
    g.font = `500 26px "Geist Mono", ui-monospace, Menlo, monospace`;
    g.fillStyle = "rgba(255,255,255,.7)";
    g.fillText(sub, 80, 72);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(0.62, 0.372, 1);
  sp.renderOrder = 5;
  return sp;
}

export function createRing(handlers) {
  const wrap = document.createElement("div");
  wrap.className = "ring3d";
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  let pixelRatio = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  wrap.append(renderer.domElement);
  const cursor = document.createElement("div");
  cursor.className = "ring-cursor";
  cursor.hidden = true;
  wrap.append(cursor);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  let camDist = 10.4;
  const placeCamera = () => {
    camera.position.set(0, camDist * 0.62, camDist * 0.8);
    camera.lookAt(0, -0.15, 0);
  };
  placeCamera();
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x1a1c17, 1.15));
  const key = new THREE.DirectionalLight(0xfff4e0, 2.1);
  key.position.set(4, 8, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xf5a623, 0.9);
  rim.position.set(-6, 3, -5);
  scene.add(rim);
  const core = new THREE.PointLight(0xf5a623, 6, 6, 1.6); // the brand glow in the dial's bore
  core.position.set(0, 0.5, 0);
  scene.add(core);

  const tilt = new THREE.Group();
  const spin = new THREE.Group();
  tilt.add(spin);
  scene.add(tilt);

  // The bezel: a dark machined plate with 88 index ticks, like the 2D map's tick ring.
  const plate = new THREE.Mesh(new THREE.RingGeometry(1.2, 3.22, 96), new THREE.MeshStandardMaterial({ color: 0x1d1f1a, metalness: 0.7, roughness: 0.55, side: THREE.DoubleSide }));
  plate.rotation.x = -Math.PI / 2;
  plate.position.y = -0.03;
  spin.add(plate);
  const ticks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.012, 0.02, 0.09), new THREE.MeshBasicMaterial({ color: 0xa9a394, transparent: true, opacity: 0.55 }), 88);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3();
  for (let i = 0; i < 88; i++) {
    const a = (i / 88) * TAU;
    q4.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a);
    v3.set(Math.sin(a) * 3.13, 0, -Math.cos(a) * 3.13);
    s3.set(1, 1, i % 4 ? 0.6 : 1.5);
    ticks.setMatrixAt(i, m4.compose(v3, q4, s3));
  }
  spin.add(ticks);

  /** @type {Map<string, any>} */
  const segs = new Map();
  let groupMeshes = [];
  let signature = "";
  let state = null;
  let filter = null;
  let hl = null; // Set of clause ids lit from another chart
  let hovered = null;
  let assembling = 0;

  const statusOf = (c) => c.assessment?.status ?? "none";
  const colourOf = (st) => new THREE.Color(st === "covered" ? css("--covered", "#3fb37f") : st === "partial" ? css("--partial", "#e8742c") : st === "gap" || st === "none" ? css("--gap", "#e5534b") : css("--na", "#686b65"));
  const sourcesOf = (c) => new Set(c.evidence.map((e) => e.item)).size;
  const heightOf = (c) => 0.3 + Math.min(sourcesOf(c), 6) * 0.07;

  function build(s) {
    for (const g of [...segs.values()].map((x) => x.mesh).concat(groupMeshes)) {
      spin.remove(g);
      g.traverse((o) => {
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose();
      });
    }
    segs.clear();
    groupMeshes = [];
    const n = s.clauses.length;
    const step = TAU / n, gap = 0.018;
    s.clauses.forEach((c, i) => {
      const a0 = i * step + gap, a1 = (i + 1) * step - gap, mid = (a0 + a1) / 2;
      const h = heightOf(c);
      const mat = new THREE.MeshStandardMaterial({ color: colourOf(statusOf(c)), metalness: 0.35, roughness: 0.42, emissive: 0x000000 });
      const mesh = new THREE.Mesh(sector(R_OUT0, R_OUT1, a0, a1, h), mat);
      mesh.userData.clause = c.id;
      const lab = labelSprite(c.id);
      lab.position.set(Math.sin(mid) * 2.6, h + 0.24, -Math.cos(mid) * 2.6);
      mesh.add(lab);
      spin.add(mesh);
      segs.set(c.id, { mesh, mat, lab, mid, h, lift: 0, st: statusOf(c), flash: 0, dir: new THREE.Vector3(Math.sin(mid), 0, -Math.cos(mid)) });
    });
    let start = 0;
    for (const g of Object.keys(s.groups)) {
      const cs = s.clauses.filter((c) => c.group === g);
      const a0 = start * step + gap, a1 = (start + cs.length) * step - gap, mid = (a0 + a1) / 2;
      start += cs.length;
      const mesh = new THREE.Mesh(sector(R_IN0, R_IN1, a0, a1, 0.14), new THREE.MeshStandardMaterial({ color: 0x4a4b44, metalness: 0.75, roughness: 0.38 }));
      mesh.userData.group = g;
      spin.add(mesh);
      groupMeshes.push(mesh);
      mesh.userData.mid = mid;
    }
  }

  function paint(s) {
    for (const c of s.clauses) {
      const sg = segs.get(c.id);
      if (!sg) continue;
      sg.st = statusOf(c);
      sg.mat.color.copy(colourOf(sg.st));
    }
    // Inner arcs: brightness is the group's readiness, and the label states it.
    for (const mesh of groupMeshes) {
      const cs = s.clauses.filter((c) => c.group === mesh.userData.group);
      const n = (k) => cs.filter((c) => statusOf(c) === k).length;
      const scored = n("covered") + n("partial") + n("gap") + n("none");
      const pct = scored ? Math.round(((n("covered") + n("partial") * 0.5) / scored) * 100) : 100;
      mesh.material.color.setScalar(0.16 + (pct / 100) * 0.34);
      if (mesh.userData.pct !== pct) {
        mesh.userData.label && mesh.remove(mesh.userData.label);
        const lab = labelSprite(mesh.userData.group, `${pct}%`);
        lab.position.set(Math.sin(mesh.userData.mid) * 1.75, 0.36, -Math.cos(mesh.userData.mid) * 1.75);
        mesh.add(lab);
        mesh.userData.label = lab;
        mesh.userData.pct = pct;
      }
    }
  }

  // Segments fly in from scattered positions into the dial; gaps land last, with a red flash.
  function assemble() {
    const gsap = window.gsap;
    if (!gsap || reduced()) return 0;
    const order = [...segs.values()].sort((a, b) => (a.st === "gap" || a.st === "none" ? 1 : 0) - (b.st === "gap" || b.st === "none" ? 1 : 0) || a.mid - b.mid);
    let end = 0;
    assembling++;
    order.forEach((sg, i) => {
      const isGap = sg.st === "gap" || sg.st === "none";
      const at = i * 0.035 + (isGap ? 0.25 : 0);
      const m = sg.mesh;
      gsap.killTweensOf([m.position, m.rotation, sg]);
      const away = 4 + Math.random() * 3;
      gsap.fromTo(m.position, { x: sg.dir.x * away, y: 2.5 + Math.random() * 3, z: sg.dir.z * away }, { x: 0, y: 0, z: 0, duration: 1.05, delay: at, ease: "expo.out" });
      gsap.fromTo(m.rotation, { x: (Math.random() - 0.5) * 2.4, y: (Math.random() - 0.5) * 2.4, z: (Math.random() - 0.5) * 2.4 }, { x: 0, y: 0, z: 0, duration: 1.05, delay: at, ease: "expo.out" });
      if (isGap) gsap.fromTo(sg, { flash: 0 }, { flash: 1, duration: 0.12, delay: at + 0.8, yoyo: true, repeat: 1, repeatDelay: 0.05, ease: "power2.out", onComplete: () => (sg.flash = 0) });
      end = Math.max(end, at + 1.2);
    });
    groupMeshes.forEach((m, i) => {
      gsap.fromTo(m.scale, { x: 0.3, y: 0.01, z: 0.3 }, { x: 1, y: 1, z: 1, duration: 0.9, delay: i * 0.05, ease: "expo.out" });
    });
    gsap.fromTo(spin.rotation, { y: spin.rotation.y - 1.1 }, { y: spin.rotation.y, duration: 1.6, ease: "expo.out" });
    gsap.delayedCall(end, () => assembling--);
    return end;
  }

  // ---- interaction
  let vel = 0, tiltTarget = 0, dragging = false, moved = 0, lastX = 0, lastY = 0, lastInput = 0, zoomTarget = camDist;
  let pointer = null; // client coords of the mouse or the hand cursor
  let handMode = false;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const el = renderer.domElement;
  const touch = () => (lastInput = performance.now());

  function pick(clientX, clientY) {
    const r = el.getBoundingClientRect();
    if (!r.width) return null;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects([...segs.values()].map((x) => x.mesh), false)[0];
    return hit?.object.userData.clause ?? null;
  }
  // For the hand: the segment whose centre is nearest on screen, so a pinch "towards" a segment selects it.
  function nearest(clientX, clientY, maxPx = 90) {
    const direct = pick(clientX, clientY);
    if (direct) return direct;
    const r = el.getBoundingClientRect();
    let best = null, bd = maxPx;
    for (const [id, sg] of segs) {
      v3.copy(sg.dir).multiplyScalar(2.6).setY(sg.h).applyMatrix4(spin.matrixWorld).project(camera);
      const d = Math.hypot(r.left + ((v3.x + 1) / 2) * r.width - clientX, r.top + ((1 - v3.y) / 2) * r.height - clientY);
      if (d < bd) (bd = d), (best = id);
    }
    return best;
  }
  function setHover(id, x, y) {
    if (id !== hovered) {
      hovered = id;
      el.style.cursor = id ? "pointer" : dragging ? "grabbing" : "grab";
    }
    handlers.onHover?.(id, x, y);
  }

  el.addEventListener("pointerdown", (e) => {
    dragging = true;
    moved = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* a synthetic pointer cannot be captured */
    }
    touch();
  });
  el.addEventListener("pointermove", (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    if (dragging) {
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      moved += Math.abs(dx) + Math.abs(dy);
      spin.rotation.y += dx * 0.008;
      vel = dx * 0.008 * 60;
      tiltTarget = Math.max(-0.3, Math.min(0.45, tiltTarget + dy * 0.004));
      lastX = e.clientX;
      lastY = e.clientY;
    }
    touch();
  });
  const up = (e) => {
    if (!dragging) return;
    dragging = false;
    if (moved < 6) {
      const id = pick(e.clientX, e.clientY);
      if (id) handlers.onOpen?.(id);
    }
    touch();
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", () => (dragging = false));
  el.addEventListener("pointerleave", () => {
    pointer = null;
    if (!dragging) setHover(null);
  });
  el.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return;
      e.preventDefault();
      zoomTarget = Math.max(8.4, Math.min(12.5, zoomTarget + e.deltaY * 0.006));
      touch();
    },
    { passive: false },
  );

  // ---- frame loop, paused whenever the dial is off-screen or the tab is hidden
  let raf = 0, visible = true, last = 0, slow = 0, degraded = false, fps = 60;
  const io = new IntersectionObserver((es) => {
    visible = es[0].isIntersecting;
    kick();
  });
  io.observe(wrap);
  const ro = new ResizeObserver(() => {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    kick();
  });
  ro.observe(wrap);
  document.addEventListener("visibilitychange", () => kick());
  function kick() {
    if (!raf && visible && wrap.isConnected && !document.hidden) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }
  function frame(t) {
    raf = 0;
    if (!visible || !wrap.isConnected || document.hidden) return;
    const dt = last ? Math.min((t - last) / 1000, 0.1) : 0.016;
    last = t;
    // Performance governor: under 30 fps for two seconds drops the pixel ratio and stops idle spin.
    if (dt > 0) fps = fps * 0.9 + (1 / dt) * 0.1;
    slow = fps < 30 ? slow + dt : 0;
    if (slow > 2 && !degraded) {
      degraded = true;
      pixelRatio = 1;
      renderer.setPixelRatio(1);
      renderer.setSize(wrap.clientWidth, wrap.clientHeight, false);
    }
    const idle = !dragging && !hovered && !assembling && t - lastInput > 1500;
    if (!dragging) {
      spin.rotation.y += vel * dt;
      vel *= Math.pow(0.04, dt); // inertia
      if (Math.abs(vel) < 0.002) vel = 0;
      if (idle && !degraded && !reduced()) spin.rotation.y += IDLE_SPIN * dt;
    }
    tilt.rotation.x += (tiltTarget - tilt.rotation.x) * Math.min(1, dt * 8);
    if (Math.abs(zoomTarget - camDist) > 0.001) {
      camDist += (zoomTarget - camDist) * Math.min(1, dt * 8);
      placeCamera();
    }
    if (pointer && !dragging && !assembling) setHover(handMode ? nearest(pointer.x, pointer.y) : pick(pointer.x, pointer.y), pointer.x, pointer.y);
    const pulse = 0.5 + 0.5 * Math.sin(t / 420);
    for (const [id, sg] of segs) {
      const on = id === hovered || hl?.has(id);
      const target = on ? 1 : 0;
      sg.lift += (target - sg.lift) * Math.min(1, dt * 12);
      if (!assembling) sg.mesh.position.set(sg.dir.x * sg.lift * 0.22, sg.lift * 0.3, sg.dir.z * sg.lift * 0.22);
      const isGap = sg.st === "gap" || sg.st === "none";
      const dim = (filter && !(sg.st === filter || (filter === "gap" && sg.st === "none"))) || (hl && !hl.has(id)) ? 0.28 : 1;
      sg.mat.opacity = dim;
      sg.mat.transparent = dim < 1;
      sg.lab.material.opacity = dim < 1 ? 0.3 : 1;
      // Gaps breathe so the eye finds them; a landing gap flashes.
      const e = (isGap ? 0.12 + pulse * 0.3 : 0) + sg.lift * 0.22 + sg.flash * 1.6;
      sg.mat.emissive.copy(sg.mat.color).multiplyScalar(e * dim);
    }
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  return {
    el: wrap,
    /** Move the persistent canvas into a freshly rendered host and bring it up to date. */
    mount(host, s, opts = {}) {
      if (wrap.parentNode !== host) host.append(wrap);
      host.classList.add("has-3d");
      state = s;
      filter = opts.filter ?? null;
      const sig = s.clauses.map((c) => `${c.id}:${heightOf(c).toFixed(2)}`).join("|");
      if (sig !== signature) {
        build(s);
        signature = sig;
      }
      paint(s);
      kick();
      return opts.assemble ? assemble() : 0;
    },
    highlight(ids) {
      hl = ids && ids.size ? ids : null;
    },
    rotateBy(dYaw, dTilt = 0) {
      spin.rotation.y += dYaw;
      vel = 0;
      tiltTarget = Math.max(-0.3, Math.min(0.45, tiltTarget + dTilt));
      touch();
    },
    zoomBy(d) {
      zoomTarget = Math.max(8.4, Math.min(12.5, zoomTarget - d));
      touch();
    },
    /** Hand cursor in 0..1 of the dial's box; null hides it. */
    setCursor(p, pinching) {
      cursor.hidden = !p;
      handMode = Boolean(p);
      if (!p) return (pointer = null), setHover(null);
      const r = el.getBoundingClientRect();
      cursor.style.transform = `translate(${p.x * r.width}px, ${p.y * r.height}px)`;
      cursor.classList.toggle("pinch", Boolean(pinching));
      pointer = { x: r.left + p.x * r.width, y: r.top + p.y * r.height };
      touch();
    },
    pickNearest: () => (pointer ? nearest(pointer.x, pointer.y, 140) : null),
    stats: () => ({ fps: Math.round(fps), pixelRatio, degraded, segments: segs.size }),
  };
}
