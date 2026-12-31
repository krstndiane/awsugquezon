// @ts-nocheck: this is drawing code around three.js, checked by eye and by check:ui.
// One number drives everything: u, the scroll position from 0 to 100.
import * as THREE from 'three';
import { buildWorld, U, T0, FIELD, SHORE, canvas, crown } from './world.js';
import { buildMascot, buildRideCloud, buildCoconut } from './mascot.js';

/** Draws the story over the page. `words` are the ones that stand inside the scene. */
export async function start(words, onLost) {
  const small = Math.min(innerWidth, innerHeight) < 620,
    $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  const V = (x, y, z) => new THREE.Vector3(x, y, z),
    cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
    lerp = (a, b, k) => a + (b - a) * k;
  const ss = (a, b, x) => {
      const k = cl((x - a) / (b - a));
      return k * k * (3 - 2 * k);
    },
    lin = (a, b, x) => cl((x - a) / (b - a));
  // Smooth curve through keys [u, ...values]
  function track(keys) {
    const n = keys[0].length - 1,
      sl = keys.map((k, i) => {
        const a = keys[Math.max(0, i - 1)],
          b = keys[Math.min(keys.length - 1, i + 1)];
        return i === 0 || i === keys.length - 1
          ? Array(n).fill(0)
          : Array.from({ length: n }, (_, j) => (b[j + 1] - a[j + 1]) / (b[0] - a[0]));
      });
    return (u) => {
      if (u <= keys[0][0]) return keys[0].slice(1);
      const L = keys.length - 1;
      if (u >= keys[L][0]) return keys[L].slice(1);
      let i = 0;
      while (keys[i + 1][0] < u) i++;
      const a = keys[i],
        b = keys[i + 1],
        h = b[0] - a[0],
        t = (u - a[0]) / h,
        t2 = t * t,
        t3 = t2 * t;
      return Array.from(
        { length: n },
        (_, j) =>
          (2 * t3 - 3 * t2 + 1) * a[j + 1] +
          (t3 - 2 * t2 + t) * h * sl[i][j] +
          (3 * t2 - 2 * t3) * b[j + 1] +
          (t3 - t2) * h * sl[i + 1][j],
      );
    };
  }

  const canvasLost = new Promise((done) =>
    $('#scene').addEventListener(
      'webglcontextlost',
      () => {
        done();
        onLost();
      },
      { once: true },
    ),
  );
  /* ---------- renderer ---------- */
  const renderer = new THREE.WebGLRenderer({
    canvas: $('#scene'),
    antialias: true,
    powerPreference: 'high-performance',
  });
  let ratio = Math.min(devicePixelRatio, small ? 1.5 : 1.75);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(50, 1, 0.08, 4200);
  scene.fog = new THREE.FogExp2('#ffffff', 0.01);
  await Promise.all([
    document.fonts.load('800 80px Montserrat'),
    document.fonts.load('600 40px Montserrat'),
  ]).catch(() => {});
  const W = buildWorld(scene, small ? { near: 15, grass: 9000 } : { near: 22, grass: 26000 }),
    g = W.group;
  const sun = new THREE.DirectionalLight('#fff', 3),
    hemi = new THREE.HemisphereLight('#fff', '#664', 1),
    fill = new THREE.DirectionalLight('#fff', 0.5);
  scene.add(sun, sun.target, hemi, fill, fill.target);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 1024 : 3072);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;

  /* ---------- light through the day ---------- */
  const DAY = [
    // u, sky top, horizon, sun colour, sun power, hemisphere sky, ground, power, fog, fog density, stars, clouds, sun x y z
    [
      0,
      '#4f86dc',
      '#f9e2ae',
      '#ffd6a0',
      3.9,
      '#cfdcff',
      '#7c7a3c',
      1.2,
      '#a3b46c',
      0.0125,
      0,
      1,
      -0.42,
      0.55,
      -0.72,
    ],
    [
      24,
      '#4a7ad8',
      '#fbe6cf',
      '#ffdca8',
      3.7,
      '#cfdcff',
      '#7c7a3c',
      1.2,
      '#a9ba86',
      0.0105,
      0,
      1,
      -0.5,
      0.72,
      -0.45,
    ],
    [
      41,
      '#5a6cd6',
      '#f3dfe6',
      '#ffe6c4',
      3.7,
      '#d4d4ff',
      '#6c7a3c',
      1.1,
      '#d6d3e4',
      0.0052,
      0,
      1,
      -0.55,
      0.8,
      -0.3,
    ],
    [
      50,
      '#6b4fc6',
      '#f6d5e2',
      '#ffe3c8',
      3.7,
      '#d9ccff',
      '#60703a',
      1.05,
      '#cdbfe6',
      0.0021,
      0,
      1,
      -0.55,
      0.78,
      -0.28,
    ],
    [
      60,
      '#6b4fc6',
      '#f6d5e2',
      '#fff0d8',
      4.0,
      '#dcd4ff',
      '#60703a',
      0.95,
      '#c9bde4',
      0.0009,
      0,
      1,
      -0.5,
      0.85,
      -0.18,
    ],
    [
      78,
      '#6b4fc6',
      '#f6d5e2',
      '#fff0d8',
      4.0,
      '#dcd4ff',
      '#60703a',
      0.95,
      '#c9bde4',
      0.0009,
      0,
      1,
      -0.5,
      0.85,
      -0.18,
    ],
    [
      79,
      '#060a1a',
      '#2b2d64',
      '#b9c0ff',
      1.9,
      '#6674c8',
      '#262a48',
      0.95,
      '#1d2145',
      0.006,
      1,
      0.12,
      -0.075,
      0.235,
      1,
    ],
    [
      89.6,
      '#080d20',
      '#333370',
      '#b9c0ff',
      1.9,
      '#6674c8',
      '#262a48',
      0.95,
      '#1d2145',
      0.006,
      1,
      0.15,
      -0.075,
      0.235,
      1,
    ],
    [
      91.3,
      '#1c1f4e',
      '#8a5a78',
      '#c9a8d8',
      0.12,
      '#6c70c4',
      '#302c44',
      0.85,
      '#4a3c66',
      0.0055,
      0.7,
      0.4,
      -0.075,
      0.2,
      1,
    ],
    [
      91.4,
      '#1c1f4e',
      '#8a5a78',
      '#ff9a4a',
      0.12,
      '#6c70c4',
      '#302c44',
      0.85,
      '#4a3c66',
      0.0055,
      0.7,
      0.4,
      -0.13,
      -0.03,
      1,
    ],
    [
      93,
      '#33307c',
      '#ee8a62',
      '#ff9a4a',
      1.4,
      '#7a72cc',
      '#3a3040',
      0.9,
      '#8a6a92',
      0.005,
      0.35,
      0.6,
      -0.13,
      0.035,
      1,
    ],
    [
      97,
      '#545bc8',
      '#ffb272',
      '#ffb060',
      3.2,
      '#b3a8ee',
      '#7a6a50',
      1.5,
      '#e2ae98',
      0.004,
      0,
      0.9,
      -0.13,
      0.11,
      1,
    ],
    [
      100,
      '#5f6ad4',
      '#ffc58a',
      '#ffc27c',
      3.6,
      '#c2baf4',
      '#8a7a55',
      1.7,
      '#f0c4a0',
      0.004,
      0,
      1,
      -0.13,
      0.16,
      1,
    ],
  ];
  const cA = new THREE.Color(),
    cB = new THREE.Color(),
    mixC = (o, a, b, k) => o.copy(cA.set(a)).lerp(cB.set(b), k);
  function light(u, eye) {
    let i = 0;
    while (i < DAY.length - 2 && DAY[i + 1][0] < u) i++;
    const a = DAY[i],
      b = DAY[i + 1],
      k = ss(0, 1, lin(a[0], b[0], u)),
      n = (j) => lerp(a[j], b[j], k);
    mixC(W.sky.top.value, a[1], b[1], k);
    mixC(W.sky.hor.value, a[2], b[2], k);
    mixC(sun.color, a[3], b[3], k);
    sun.intensity = n(4);
    mixC(hemi.color, a[5], b[5], k);
    mixC(hemi.groundColor, a[6], b[6], k);
    hemi.intensity = n(7);
    mixC(scene.fog.color, a[8], b[8], k);
    scene.fog.density = n(9);
    W.sky.stars.value = n(10);
    W.sky.cl.value = n(11);
    const d = V(n(12), n(13), n(14)).normalize();
    W.sky.dir.value.copy(d);
    W.sky.sunC.value.copy(sun.color);
    W.sky.glow.value = u < 78 ? 1 : u < 91.35 ? 0.3 * (1 - ss(90, 91.3, u)) : ss(91.4, 93.6, u);
    W.sky.disc.value = u < 78 ? 1 : ss(91.5, 92.4, u);
    U.sunDir.value.copy(d);
    U.sunCol.value.copy(sun.color).multiplyScalar(sun.intensity / 3.4);
    W.sea.lit.value.copy(d);
    W.sea.litC.value.copy(sun.color).multiplyScalar(0.75 * Math.min(1, sun.intensity));
    W.sea.foam.value
      .copy(hemi.color)
      .lerp(cA.set('#fff'), 0.5)
      .multiplyScalar(cl(hemi.intensity * 0.75));
    W.cloudMat.color.copy(cA.set('#ffffff')).lerp(W.sky.hor.value, 0.25);
    W.cloudMat.opacity = 0.8;
    // Shadow box follows the shot
    const focus =
        u < 40
          ? V(eye.x * 0.5 + 1, 0, eye.z - 9)
          : u < 79
            ? V(FIELD.x, 0, FIELD.z)
            : V(SHORE.x, 0, SHORE.z - 5),
      ext = u < 40 ? 27 : u < 48 ? 60 : u < 79 ? 122 : 24;
    if (u >= 40 && u < 48) focus.set(0, 0, -20);
    const dd = d.clone();
    dd.y = Math.max(dd.y, 0.1);
    sun.position.copy(focus).addScaledVector(dd.normalize(), 160);
    sun.target.position.copy(focus);
    const c = sun.shadow.camera;
    if (c.right !== ext) {
      c.left = c.bottom = -ext;
      c.right = c.top = ext;
      c.near = 1;
      c.far = 420;
      c.updateProjectionMatrix();
      sun.shadow.normalBias = ext > 50 ? 0.3 : 0.05;
    }
  }

  /* ---------- camera path ---------- */
  const climbTh = (u) => Math.PI * 2 * lin(17.5, 43, u),
    climbR = track([
      [16, 2.3],
      [18, 2.5],
      [22, 5.0],
      [36, 5.6],
      [40, 7.4],
      [43, 9],
    ]),
    climbH = track([
      [16, 0.4],
      [18, 0.7],
      [22, 3.6],
      [36, 14],
      [40, 18.6],
      [43, 21.5],
    ]),
    ninjaH = track([
      [15.4, 2.3],
      [18, 3.8],
      [22, 4.6],
      [36, 14.9],
      [39.5, 17.8],
    ]),
    climbT = track([
      [16, 13],
      [18, 9.5],
      [22, 4.0],
      [36, 14.6],
      [40, 18.6],
      [43, 21.2],
    ]);
  const keysA = [
    [0, 0, 1.15, 13.6, 0, 2.75, 2, 50, 0, 0],
    [5, -1.5, 1.3, 12.6, 0, 2.2, 3, 50, 0, 0],
    [9.5, -2.3, 1.05, 9.8, 0.6, 1.3, 2, 50, 0, 0],
    [13, 0.9, 0.75, 3.0, 3, 3.2, -4, 54, 0, 0],
  ];
  for (let u = 16.5; u <= 41.5; u += 1) {
    const th = climbTh(u),
      r = climbR(u)[0];
    keysA.push([
      u,
      T0.x + Math.sin(th) * r,
      climbH(u)[0],
      T0.z + Math.cos(th) * r,
      T0.x,
      climbT(u)[0],
      T0.z,
      lerp(62, 48, ss(17, 22, u)),
      0,
      0,
    ]);
  }
  keysA.push(
    [44, 3, 23.5, 5, 2, 23, -20, 50, 0, 0],
    [48, 2, 29, -8, 0, 28, -120, 52, 0, 0],
    [52, 0, 50, -70, 0, 26, -240, 52, 0.1, 0],
    [57, 0, 104, -182, 0, 0, -256, 50, 0.8, 0],
    [60.5, 0, 121, -245, 0, 0, -249, 50, 1, 0],
    [64.5, 0, 118, -247, 0, 0, -250, 50, 1, 0.0],
    [70, 0, 66, -266, 0, 0, -268, 52, 1, 0.5],
    [74, 0, 34, -268, 0, 0, -270, 52, 1, 0.85],
    [79, 0, 30, -268, 0, 0, -270, 52, 1, 0.9],
  );
  const camA = track(keysA),
    sz = SHORE.z,
    camB = track([
      [79, 0, 2.3, sz - 15, -0.4, 3.6, sz, 46, 0, 0],
      [86, 0, 2.2, sz - 14.6, -0.4, 3.5, sz, 46, 0, 0],
      [91, -0.2, 1.5, sz - 12.2, -0.7, 2.6, sz, 46, 0, 0],
      [96, 0.5, 1.2, sz - 12.6, -0.5, 2.9, sz, 48, 0, 0],
      [100, 0.9, 1.15, sz - 13.6, -0.5, 3.3, sz, 50, 0, 0],
    ]);
  const eye = V(),
    tgt = V();
  function camera(u, t) {
    const k = (u < 79 ? camA : camB)(u);
    eye.set(k[0], k[1], k[2]);
    tgt.set(k[3], k[4], k[5]);
    if (u > 52 && u < 70) eye.y *= 1 + 0.5 * portrait() * ss(52, 58, u) * (1 - ss(64, 70, u));
    {
      const s = Math.min(0.05, 0.012 + eye.y * 0.002);
      eye.x += Math.sin(t * 0.7) * s;
      eye.y += Math.sin(t * 0.9 + 1) * s * 0.7;
      const lean =
        (u < 16 ? 0.55 : u < 44 ? 0.3 : u < 79 ? 1.2 : 0.4) *
        (1 - ss(66, 69, u) * (1 - ss(78, 79, u)));
      eye.x += point.x * lean;
      eye.y += point.y * lean * 0.3;
    }
    const up = V(-Math.sin(k[8]) * k[7], 1 - k[7], -Math.cos(k[8]) * k[7]).normalize();
    cam.position.copy(eye);
    cam.up.copy(up);
    cam.lookAt(tgt);
    const as = innerWidth / innerHeight,
      wide = u > 54 && u < 66 ? 1.82 : 1.25;
    let f = k[6];
    if (as < wide)
      f =
        (2 *
          Math.atan(
            Math.tan((f * Math.PI) / 360) * Math.pow(wide / as, u > 54 && u < 66 ? 1 : 0.55),
          ) *
          180) /
        Math.PI;
    cam.aspect = as;
    cam.fov = Math.min(f, 104);
    // On a phone the words need the lower half, so lift the picture above them.
    const lift =
      portrait() *
      innerHeight *
      (0.1 * (1 - ss(5, 11, u)) + 0.2 * ss(55, 59, u) * (1 - ss(65, 68, u)));
    if (lift > 0.5) cam.setViewOffset(innerWidth, innerHeight, 0, lift, innerWidth, innerHeight);
    else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /* ---------- words that live inside the grove ---------- */
  const FF = 'Montserrat,sans-serif';
  // Letters with depth: a soft shadow on the scene, a dark side below, a lit face and a thin bright rim
  const CREAM = ['#ffffff', '#fffaf0', '#f3e4c8'],
    GOLD = ['#ffe3a3', '#ffab2e', '#f07c00'];
  const word = (lines, w, h) =>
    canvas(w, h, (x) => {
      const [f, r] = [0, 1].map(() => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c.getContext('2d');
      });
      lines.forEach(([s, size, y, wt = 800, sp = -0.03, dx = 0, tone = CREAM]) => {
        for (const c of [x, f, r]) {
          c.font = `${wt} ${size}px ${FF}`;
          c.letterSpacing = `${size * sp}px`;
          c.textAlign = 'center';
        }
        const px = w / 2 + dx,
          top = y - size * 0.72,
          deep = Math.max(3, Math.round(size * 0.035));
        const fade = (stops) => {
          const G = f.createLinearGradient(0, top, 0, y);
          stops.forEach((c, i) => G.addColorStop(i / (stops.length - 1), c));
          return G;
        };
        x.save();
        x.shadowColor = 'rgb(16 12 30 / 55%)';
        x.shadowBlur = size * 0.11;
        x.shadowOffsetY = size * 0.05;
        x.fillStyle = '#2b1a2e';
        x.fillText(s, px, y + deep);
        x.restore();
        for (let d = deep; d > 0; d--) {
          x.fillStyle = tone === GOLD ? '#7a3300' : '#6d4a35';
          x.fillText(s, px, y + d);
        }
        f.clearRect(0, 0, w, h);
        f.globalCompositeOperation = 'source-over';
        f.fillStyle = fade(tone);
        f.fillText(s, px, y);
        // The rim is what is left of a bright copy after the same letters, a little lower, are cut out
        r.globalCompositeOperation = 'source-over';
        r.clearRect(0, 0, w, h);
        r.fillStyle = '#fff';
        r.fillText(s, px, y);
        r.globalCompositeOperation = 'destination-out';
        r.fillText(s, px, y + Math.max(2, size * 0.014));
        f.globalAlpha = 0.9;
        f.drawImage(r.canvas, 0, 0);
        f.globalAlpha = 1;
        x.drawImage(f.canvas, 0, 0);
      });
    });
  const title = new THREE.Mesh(
    new THREE.PlaneGeometry(20.4, 10.2),
    new THREE.MeshBasicMaterial({
      map: word(
        [
          [words.group, 196, 330, 800, -0.03, 180],
          [words.place, 540, 800, 800, -0.045],
        ],
        2048,
        1024,
      ),
      transparent: true,
      fog: false,
      toneMapped: false,
      depthWrite: false,
    }),
  );
  title.position.set(-0.3, 7.1, -6);
  scene.add(title);
  const steps = words.steps.map((l, i) => {
    const u = 23.6 + i * 5.9,
      th = climbTh(u) - 0.12,
      h = climbH(u)[0],
      R = 2.3,
      arc = 1.36;
    const geo = new THREE.CylinderGeometry(R, R, R * arc * 0.5, 48, 1, true, th - arc / 2, arc);
    const m = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        map: word(
          [
            [l[0], 350, 300, 800, -0.04, 0, GOLD],
            [l[1], 148, 480, 700],
          ],
          1200,
          600,
        ),
        transparent: true,
        fog: false,
        toneMapped: false,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
    );
    m.position.set(T0.x, h - 0.3, T0.z);
    m.userData = { u };
    scene.add(m);
    return m;
  });

  /* ---------- cast ---------- */
  const N = buildMascot(),
    ride = buildRideCloud(),
    nut = buildCoconut();
  scene.add(N.root, ride, nut.g);
  const slash = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: canvas(512, 64, (x, w, h) => {
        const G = x.createLinearGradient(0, 0, w, 0);
        G.addColorStop(0, 'rgba(255,255,255,0)');
        G.addColorStop(0.7, '#fff');
        G.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = G;
        x.beginPath();
        x.moveTo(0, h / 2);
        x.quadraticCurveTo(w * 0.7, -h * 0.1, w, h / 2);
        x.quadraticCurveTo(w * 0.7, h * 1.1, 0, h / 2);
        x.fill();
      }),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }),
  );
  slash.renderOrder = 20;
  scene.add(slash);
  const moon = new THREE.Mesh(
    new THREE.CircleGeometry(1, 72),
    new THREE.MeshBasicMaterial({
      color: '#fbf5e9',
      fog: false,
      toneMapped: false,
      transparent: true,
    }),
  );
  scene.add(moon);
  const lamp = new THREE.PointLight('#ffb35c', 0, 9, 1.6);
  lamp.position.set(-1.6, 1.5, sz - 7.4);
  scene.add(lamp);
  // The sprout: a real coconut palm starts as a shoot from a fallen nut
  const sprout = new THREE.Group();
  sprout.position.set(-3.0, 0, sz - 4.6);
  scene.add(sprout);
  const sTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.14, 1, 14, 10), W.trunkMat),
    sCrown = new THREE.Mesh(crown('near', 15, 3.0), W.leafNear),
    sNut = new THREE.Mesh(new THREE.SphereGeometry(0.3, 28, 20), nut.husk);
  sTrunk.geometry.translate(0, 0.5, 0);
  sNut.scale.set(1.15, 0.85, 1);
  sNut.position.y = 0.13;
  sprout.add(sTrunk, sCrown, sNut);
  sprout.traverse((o) => (o.castShadow = o.receiveShadow = true));

  const q1 = new THREE.Quaternion(),
    q2 = new THREE.Quaternion(),
    eul = new THREE.Euler(),
    bas = new THREE.Matrix4(),
    Y = V(0, 1, 0);
  const yaw = (a) => new THREE.Quaternion().setFromAxisAngle(Y, a),
    look = (f, up) => {
      const x = V().crossVectors(up, f).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(bas.makeBasis(x, up.clone(), f.clone()));
    };
  const inCam = (x, y, z) => V(x, y, z).applyMatrix4(cam.matrixWorld),
    camQ = (x, y, z) => cam.quaternion.clone().multiply(q1.setFromEuler(eul.set(x, y, z)).clone());
  const M0 = V(0, 0, 8.3),
    runTo = V(T0.x - 0.25, 0, T0.z + 1.0);
  const portrait = () => cl((1.5 - innerWidth / innerHeight) / 0.9);
  function cast(u, t) {
    const P = N.poses;
    let pos,
      q,
      pose,
      wind,
      s = 1,
      vis = true;
    ride.visible = false;
    nut.g.visible = false;
    slash.visible = false;
    const pr = portrait();
    if (u < 15.6) {
      // path, turn, run, jump
      const r = ss(8.2, 13.8, u),
        turn = ss(6.8, 8.8, u),
        d = runTo.clone().sub(M0),
        k = lerp(0, 34, lin(8.2, 14, u));
      pos = M0.clone().addScaledVector(d, r);
      q = yaw(lerp(0, Math.PI - 0.32, turn));
      pose = N.mix(N.mix(P.wave(t), P.ready(t), ss(6.2, 7.8, u)), P.run(t, k), ss(8.2, 9.4, u));
      wind = lerp(0.2, 0.95, ss(8.4, 10, u));
      const j = ss(13.4, 15.6, u);
      if (j > 0) {
        const a = wallPose(15.6);
        pos.lerp(a.pos, j);
        pos.y += Math.sin(j * Math.PI) * 0.5;
        q.slerp(a.q, j);
      }
    } else if (u < 39.5) {
      const a = wallPose(u);
      pos = a.pos;
      q = a.q;
      pose = P.run(t, u * 5.2);
      pose.tilt = [0.22, 0, pose.tilt[2]];
      wind = 0.8;
    } else if (u < 64.5) {
      // leap from the crown, land on the cloud, ride
      const a = wallPose(39.5),
        k = ss(39.5, 46.5, u),
        o = rideOff(u, pr),
        land = inCam(...o);
      pos = a.pos.clone().lerp(land, k);
      pos.y += Math.sin(k * Math.PI) * 4.4;
      const face = yaw(
        lerp(Math.PI * 2 + 0.35, Math.PI + 0.3, ss(49.5, 54, u)) - 0.25 * Math.sin(t * 0.6),
      );
      q = a.q.clone().slerp(face, ss(39.5, 43, u));
      const lookUp = ss(56, 60, u) * 0.62;
      if (lookUp > 0) q.slerp(camQ(0.1, -0.1, 0.1 * Math.sin(t * 0.8)), lookUp);
      const flip = ss(40, 45.4, u);
      if (flip > 0 && flip < 1) q.multiply(q2.setFromAxisAngle(V(1, 0, 0), flip * Math.PI * 2));
      pose = N.mix(
        N.mix(P.run(t, u * 5.2), P.tuck(t), ss(39.5, 41, u)),
        P.ride(t),
        ss(44, 46.4, u),
      );
      wind = lerp(0.8, 0.6, ss(44, 50, u));
      ride.visible = u > 41;
      const c = inCam(...rideOff(u, pr));
      ride.position.copy(c).add(V(0, -0.3 + 0.04 * Math.sin(t * 2.6), 0));
      ride.position.addScaledVector(V(1, -0.3, -1), (1 - ss(41, 46, u)) * 16);
      ride.quaternion.copy(yaw(0.3));
      ride.scale.setScalar(1 - 0.06 * Math.sin(ss(46, 48, u) * Math.PI));
    } else if (u < 79) {
      // dive with the coconut, one cut
      const k = ss(64.5, 67, u),
        cut = ss(69.6, 70.5, u),
        from = inCam(...rideOff(64.5, pr));
      pos = from.lerp(
        inCam(
          lerp(-2.5, -1.5, pr) + 0.12 * Math.sin(t * 1.4),
          0.25 + 0.14 * Math.sin(t * 1.9) - 0.8,
          -5.6,
        ),
        k,
      );
      q = yaw(Math.PI + 0.3).slerp(camQ(0.15, 0.3, 0.22 * Math.sin(t * 0.9)), k);
      pose = N.mix(P.ride(t), P.dive(t), k);
      wind = 0.95;
      if (cut > 0) {
        pos.lerp(inCam(2.7, 0.9, -4.6), cut);
        pose = N.mix(pose, P.slash(t), Math.min(1, cut * 3));
        const e = ss(70.6, 72.4, u);
        pos.lerp(inCam(6, 4.6, -5), e);
      }
      if (u < 69) {
        ride.visible = true;
        ride.position
          .copy(inCam(...rideOff(64.5, pr)))
          .add(V(0, -0.3, 0))
          .addScaledVector(V(0.9, 0, -0.4), ss(64.5, 68, u) * 9);
        ride.position.y += ss(65, 68, u) * 6;
      }
      nut.g.visible = u > 65;
      const drop = ss(65, 68, u),
        o = ss(70.9, 72.7, u),
        sep = ss(70.2, 71.5, u),
        zoom = ss(71.2, 74, u),
        spin = 1 - ss(66, 69.8, u);
      nut.g.position.copy(inCam(lerp(0.4, 0, zoom), lerp(4.4, 0, drop), lerp(-5.4, -2.35, zoom)));
      nut.g.quaternion.copy(camQ(spin * 6, Math.PI / 2 + spin * 3, 0));
      nut.g.scale.setScalar(0.95);
      nut.halves.forEach((h, i) => {
        const s = i ? -1 : 1;
        h.position.set(
          0,
          i ? -0.6 * o : 0,
          -s * (i ? 1.0 * sep + 1.5 * o : 1.0 * sep * (1 - zoom)),
        );
        h.rotation.set(0, i ? 1.15 * o : (-Math.PI / 2) * o, i ? 0.3 * o : 0);
      });
      const sl = lin(69.9, 71, u);
      if (sl > 0 && sl < 1) {
        slash.visible = true;
        slash.position.copy(inCam(0.3, 0, -4));
        slash.quaternion.copy(camQ(0, 0, 1.25));
        slash.scale.set(7.5 * ss(0, 0.4, sl), 0.16 * (1 - ss(0.35, 1, sl)) + 0.01, 1);
        slash.material.opacity = 1 - ss(0.5, 1, sl);
      }
      if (u > 75) vis = false;
    } else {
      const up = ss(92, 94.4, u);
      pos = V(lerp(-0.95, -0.75, up), 0, sz - 6.6);
      q = yaw(lerp(0.12, Math.PI + 0.1, up));
      pose = N.mix(P.sit(t), P.ready(t), ss(91.6, 92.8, u));
      pose = N.mix(pose, P.wave(t), ss(93.4, 95, u));
      pos.y += 0.25 * Math.sin(up * Math.PI);
      wind = 0.25;
    }
    const party = ss(0, 0.25, t - cheerAt) * (1 - ss(1.7, 2.3, t - cheerAt));
    if (party > 0) {
      pose = N.mix(pose, P.cheer(t), party);
      pos.y += party * 0.28 * Math.abs(Math.sin((t - cheerAt) * 6));
    }
    if (u < 7 || u > 94) {
      pose.head = [
        pose.head[0] - point.y * 0.22,
        pose.head[1] + point.x * 0.5 * (u > 94 ? -1 : 1),
        pose.head[2],
      ];
    }
    N.root.visible = vis;
    N.root.position.copy(pos);
    N.root.quaternion.copy(q);
    N.root.scale.setScalar(s);
    N.apply(pose, t, wind);
  }
  function wallPose(u) {
    const th = climbTh(Math.max(u, 17.5)) + lerp(0.35, 0.78, ss(18, 23, u)) + ss(16, 40, u) * 0.15,
      rad = V(Math.sin(th), 0, Math.cos(th)),
      h = ninjaH(u)[0];
    return {
      pos: V(T0.x, h, T0.z).addScaledVector(rad, 0.2 + 0.06 * Math.exp(-h)),
      q: look(Y, rad),
    };
  }
  function rideOff(u, pr) {
    const k = ss(53, 60, u);
    return [
      lerp(lerp(2.3, 2.3, k), lerp(0.9, 0.4, k), pr),
      lerp(-1.6, 3.25, k),
      lerp(-6.6, -12.5, k),
    ];
  }

  /* ---------- page copy ---------- */
  const panels = $$('[data-in]').map((e) => ({
      e,
      a: +e.dataset.in,
      b: +e.dataset.out,
      dx: +(e.dataset.dx || 0),
    })),
    cream = $('#cream'),
    nav = $('#grove-nav'),
    meter = $('#climber'),
    alt = $('#alt'),
    sheet = $('#welcome'),
    veil = $('#veil'),
    pv = V();
  function project(p) {
    pv.copy(p).project(cam);
    return [(pv.x * 0.5 + 0.5) * innerWidth, (-pv.y * 0.5 + 0.5) * innerHeight];
  }
  const moonDir = V(-0.075, 0.235, 1).normalize();
  function page(u, t) {
    for (const p of panels) {
      const i = p.a <= 0 ? 1 : ss(p.a, p.a + 1.6, u),
        o = p.b >= 100 ? 0 : ss(p.b - 1.6, p.b, u),
        v = i * (1 - o);
      p.e.style.opacity = v;
      p.e.style.pointerEvents = v < 0.5 ? 'none' : 'auto';
      p.e.style.transform = `translate3d(${(1 - i) * p.dx}px,${(1 - i) * 46 - o * 60}px,0)`;
    }
    const diag = (Math.hypot(innerWidth, innerHeight) / 2) * 1.06;
    let r = 0,
      x = innerWidth / 2,
      y = innerHeight / 2,
      solid = false;
    if (u > 72.6 && u < 79) {
      const hp = nut.halves[0].getWorldPosition(V());
      [x, y] = project(hp);
      const d = hp.distanceTo(cam.position),
        base = (((0.64 * 0.95) / d / Math.tan((cam.fov * Math.PI) / 360)) * innerHeight) / 2;
      r = lerp(base, diag * 1.3, Math.pow(ss(72.6, 75, u), 1.8));
      cream.style.opacity = ss(72.6, 73.2, u);
      solid = u > 75.2;
    } else if (u >= 79 && u < 90) {
      const m = project(moon.position),
        k = ss(85.2, 88.6, u),
        mr = ((moon.scale.x / 1500 / Math.tan((cam.fov * Math.PI) / 360)) * innerHeight) / 2;
      x = lerp(innerWidth / 2, m[0], ss(85.2, 87.8, u));
      y = lerp(innerHeight / 2, m[1], ss(85.2, 87.8, u));
      r = Math.exp(lerp(Math.log(diag * 1.25), Math.log(mr), k));
      if (k >= 1) r = 0;
      solid = u < 85.1;
      cream.style.opacity = 1;
    }
    cream.style.clipPath = `circle(${r.toFixed(1)}px at ${x.toFixed(1)}px ${y.toFixed(1)}px)`;
    const sh = $('#shade');
    sh.style.transform = `translate3d(${lerp(6, -14, lin(74, 87, u))}%,${Math.sin(t * 0.8) * 0.6}%,0) rotate(${lerp(-5, 6, lin(74, 87, u)) + Math.sin(t * 0.9) * 0.7}deg)`;
    sheet.style.opacity = 1 - ss(84.2, 85.8, u);
    $$('#welcome li').forEach((li, i) => {
      const k = ss(74.4 + i * 0.5, 76.4 + i * 0.5, u);
      li.style.opacity = k;
      li.style.transform = `translate3d(${(1 - k) * (i % 2 ? 12 : -12)}vw,0,0)`;
      li.style.setProperty('--w', k);
    });
    const pic = $('#welcome img'),
      pk = ss(74, 77.5, u);
    pic.style.opacity = pk;
    pic.style.transform = `translate3d(0,${(1 - pk) * 18}vh,0) rotate(${(1 - pk) * -9 + Math.sin(t * 0.8) * 1.1}deg)`;
    nav.classList.toggle('ink', u > 74.2 && u < 86);
    document.body.classList.toggle('on-cream', (u > 74.2 && u < 86) || u > 95.6);
    const prog = u / 100;
    meter.style.transform = `translateY(${-prog * alt.clientHeight}px)`;
    $('#grown').style.transform = `scaleY(${prog})`;
    $$('#grove-nav nav a').forEach((a) =>
      a.classList.toggle('on', u >= +a.dataset.a && u < +a.dataset.b),
    );
    veil.classList.toggle('deep', u > 55.5 && u < 69);
    veil.style.opacity =
      u < 14
        ? 0.85
        : u < 40
          ? 0.5
          : u < 53
            ? 0.5
            : u < 72
              ? lerp(0.5, 1, ss(56, 60, u))
              : u > 88
                ? lerp(0.75, 0.6, ss(93, 95.6, u))
                : 0;
    return solid;
  }

  /* ---------- small life: egrets, boats, dust, the visitor's pointer ---------- */
  const point = { x: 0, y: 0, tx: 0, ty: 0 };
  let cheerAt = -9;
  if (matchMedia('(pointer: fine)').matches)
    addEventListener(
      'pointermove',
      (e) => {
        point.tx = (e.clientX / innerWidth) * 2 - 1;
        point.ty = 1 - (e.clientY / innerHeight) * 2;
      },
      { passive: true },
    );
  const puffs = Array.from({ length: 14 }, (_, i) => {
    const m = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: W.cloudMat.map,
        color: '#d9c39a',
        transparent: true,
        depthWrite: false,
        opacity: 0,
      }),
    );
    m.userData.at = 8.9 + i * 0.36;
    scene.add(m);
    return m;
  });
  function extras(u, t) {
    g.egrets.visible = u > 43 && u < 67;
    if (g.egrets.visible) {
      // First low over the grove beside the cloud, then below the lens across the field
      const high = u > 56.5,
        k = high ? lin(56.5, 67, u) : lin(43, 56.5, u);
      if (high)
        g.egrets.position.set(lerp(-125, 120, k), 62 + 3 * Math.sin(t * 0.4), lerp(-238, -262, k));
      else
        g.egrets.position.set(
          lerp(-62, 46, k) + Math.sin(t * 0.2) * 3,
          lerp(29, 58, k),
          lerp(-62, -150, k),
        );
      g.egrets.rotation.set(0, high ? 1.65 : 1.95, 0.06 * Math.sin(t * 0.3));
      g.egrets.scale.setScalar(high ? 1.5 : 1.15);
    }
    if (g.bangka.visible) {
      const night = 1 - ss(91, 95, u);
      g.bangka.userData.boats.forEach((o, i) => {
        o.b.position.y = 0.1 + 0.12 * Math.sin(t * 0.8 + i * 2);
        o.hullG.rotation.set(
          0.03 * Math.sin(t * 0.9 + i),
          o.r + 0.04 * Math.sin(t * 0.2 + i),
          0.035 * Math.sin(t * 0.7 + i * 3),
        );
        const f =
          (0.86 + 0.14 * Math.sin(t * 7 + i * 5) * Math.sin(t * 3.1 + i)) * (0.25 + 0.75 * night);
        o.L.material.opacity = f;
        o.T.material.opacity = f * 0.8 * night;
        o.T.scale.x = 1 + 0.12 * Math.sin(t * 1.7 + i);
      });
    }
    const d = runTo.clone().sub(M0);
    for (const m of puffs) {
      const age = u - m.userData.at;
      m.visible = u < 16 && age > 0 && age < 2.4;
      if (!m.visible) continue;
      const k = age / 2.4;
      m.position.copy(M0).addScaledVector(d, ss(8.2, 13.8, m.userData.at));
      m.position.x += Math.sin(m.userData.at * 9) * 0.16;
      m.position.y = 0.1 + k * 0.42;
      m.scale.setScalar(0.25 + k * 1.15);
      m.material.opacity = 0.42 * (1 - k);
    }
  }
  $('#scene').addEventListener('click', (e) => {
    if (!N.root.visible) return;
    const [x, y] = project(N.root.position.clone().add(V(0, 0.8, 0))),
      top = project(N.root.position.clone().add(V(0, 1.8, 0)));
    if (Math.hypot(e.clientX - x, e.clientY - y) < Math.max(44, Math.abs(top[1] - y) * 1.3))
      cheerAt = clock;
    dispatchEvent(new Event('ninja'));
  });
  let clock = 0;

  /* ---------- frame ---------- */
  function resize() {
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
  }
  addEventListener('resize', resize);
  resize();
  function show(u, t) {
    clock = t;
    U.time.value = t;
    camera(u, t);
    light(u, eye);
    cast(u, t);
    title.material.opacity = 1 - ss(8.5, 11.5, u);
    title.visible = u < 11.5;
    title.scale.setScalar(
      Math.min(1, (2 * 19.6 * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect * 0.92) / 20),
    );
    steps.forEach((m) => m.scale.setScalar(lerp(1, 0.56, portrait())));
    steps.forEach((m) => {
      const d = Math.abs(u - m.userData.u);
      m.material.opacity = 1 - ss(2.0, 3.1, d);
      m.visible = d < 3.1;
    });
    const low = u < 47,
      sky = u >= 38 && u < 79,
      shore = u >= 79;
    g.near.visible = g.hero.visible = u < 60;
    g.young.visible = g.grass.visible = low;
    g.mid.visible = u < 62;
    g.midField.visible = g.date.visible = u >= 30 && !shore;
    g.far.visible = sky;
    g.beach.visible =
      g.sea.visible =
      g.shoreGrass.visible =
      g.fire.visible =
      g.bangka.visible =
        shore;
    g.mount.visible = u > 32 && u < 60;
    g.mount.children.forEach((m) => (m.material.opacity = ss(32, 42, u) * 0.85));
    g.clouds.visible = u < 62 && u > 14;
    g.high.visible = u > 50 && u < 74;
    g.shafts.visible = u < 24;
    W.shaftMat.opacity = 0.13 * (1 - ss(18, 24, u));
    g.motes.visible = u < 30;
    extras(u, t);
    g.high.position.x = Math.sin(t * 0.1) * 4;
    g.fire.material.opacity = 1 - ss(91, 94, u);
    fill.position.copy(cam.position);
    fill.target.position.copy(N.root.position);
    fill.intensity = shore ? lerp(0.55, 1.7, ss(91, 96, u)) : 1.6;
    lamp.intensity = shore ? 2.2 * (1 - ss(91, 94, u)) : 0;
    moon.visible = shore && u < 94;
    moon.position.copy(cam.position).addScaledVector(moonDir, 1500);
    moon.position.y -= ss(90, 94, u) * 120;
    moon.scale.setScalar(98);
    moon.lookAt(cam.position);
    moon.material.opacity = 1 - ss(90.5, 93.5, u);
    if (shore) {
      const gr = ss(88.5, 99.5, u),
        h = Math.pow(gr, 1.3) * 5.4;
      sTrunk.scale.set(0.35 + gr * 0.85, Math.max(0.01, h), 0.35 + gr * 0.85);
      sTrunk.visible = h > 0.05;
      sCrown.position.y = 0.22 + h;
      sCrown.scale.setScalar(0.13 + 0.95 * Math.pow(gr, 0.8));
    }
    sprout.visible = shore;
    sprout.position.y = 0;
    const solid = page(u, t);
    if (!solid) renderer.render(scene, cam);
  }

  renderer.shadowMap.autoUpdate = false;
  const track0 = $('#track'),
    span = () => Math.max(1, track0.offsetHeight - innerHeight),
    toU = () => cl(scrollY / span()) * 100,
    goTo = (u, behavior = 'smooth') => scrollTo({ top: (u / 100) * span(), behavior });
  let cur = toU(),
    last = 0,
    slow = 0,
    n = 0,
    gust = 0,
    stopped = false;
  // Links to a part of the story, from the menu, the address bar or the back button
  const stops = Object.fromEntries($$('[data-stop]').map((e) => [e.id, +e.dataset.stop]));
  $$('a[href^="#"]').forEach((a) =>
    a.addEventListener('click', (e) => {
      const u = stops[a.hash.slice(1)];
      if (u === undefined) return;
      e.preventDefault();
      history.replaceState(null, '', a.hash);
      goTo(u);
      $(a.hash).focus({ preventScroll: true });
    }),
  );
  if (stops[location.hash.slice(1)] !== undefined) {
    cur = stops[location.hash.slice(1)];
    goTo(cur, 'instant');
  }
  // Keyboard and screen reader users can reach every link; the story follows them
  document.addEventListener('focusin', (e) => {
    const p = e.target.closest('[data-in]');
    if (!p || !e.target.matches('a,button')) return;
    const u = toU(),
      a = +p.dataset.in,
      b = Math.min(100, +p.dataset.out);
    if (u < a || u > b)
      goTo(p.dataset.stop ? +p.dataset.stop : a <= 0 ? 0 : b >= 100 ? 100 : (a + b) / 2);
  });

  show(cur, 1);
  await renderer.compileAsync(scene, cam);
  renderer.shadowMap.needsUpdate = true;
  show(cur, 1);
  canvasLost.then(() => {
    stopped = true;
  });
  const loop = (ms) => {
    if (stopped) return;
    const dt = Math.min(0.1, (ms - last) / 1000);
    last = ms;
    const to = toU(),
      before = cur;
    cur += (to - cur) * (1 - Math.exp(-dt * 5.5));
    if (Math.abs(to - cur) < 0.002) cur = to;
    const ease = 1 - Math.exp(-dt * 3.2);
    point.x += (point.tx - point.x) * ease;
    point.y += (point.ty - point.y) * ease;
    gust +=
      (Math.min(1, Math.abs(cur - before) / Math.max(dt, 0.001) / 14) - gust) *
      (1 - Math.exp(-dt * 2));
    U.gust.value = 1 + gust * 0.55;
    // The ninja is what moves in the shadows, so every second frame is enough
    renderer.shadowMap.needsUpdate = n % 2 === 0;
    show(cur, ms / 1000);
    if (n++ > 30) slow = slow * 0.95 + dt * 0.05;
    if (n > 90 && slow > 0.028 && ratio > 0.8) {
      ratio = Math.max(0.75, ratio * 0.82);
      resize();
      n = 0;
      slow = 0;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
