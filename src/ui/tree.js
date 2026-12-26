// The world tree on Home. Each world grows its own from its id, so it's always the same one. It's drawn once and
// then left alone: nothing here runs while Home is idle.

const WIDE = 1000;
const TALL = 430;
const STEP = 5;
const REACH = 60;
const TAKEN = 9;

function random(seed) {
  let a = 2166136261;
  for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Space colonisation: points of light are scattered through the crown, branches grow towards the ones nearest
 * them, and a point is used up once something reaches it. That's what makes it look grown and not drawn.
 */
function grow(seed) {
  const rnd = random(seed);
  const light = [];
  const lean = (rnd() - 0.5) * 50;
  // A broad canopy, like an ash: a high arch of leaf clouds with a few smaller ones tucked beneath.
  const cloud = (x, y, rx, ry) => ({ x: x + (rnd() - 0.5) * 46, y: y + (rnd() - 0.5) * 30, rx: rx * (0.88 + rnd() * 0.3), ry: ry * (0.88 + rnd() * 0.3) });
  const arch = (t) => Math.sin(Math.PI * (0.1 + t * 0.8));
  const upper = Array.from({ length: 9 }, (_, i) => cloud(85 + (i / 8) * 830, TALL - 118 - arch(i / 8) * 208, 92, 44 + arch(i / 8) * 26));
  const lower = Array.from({ length: 4 }, (_, i) => cloud(262 + i * 159, TALL - 188 - arch(0.2 + i * 0.2) * 34, 62, 30));
  const scatter = (o, n) => { for (let i = 0; i < n; i++) { const a = rnd() * Math.PI * 2; const r = Math.sqrt(rnd()); light.push({ x: o.x + Math.cos(a) * r * o.rx, y: o.y + Math.sin(a) * r * o.ry, near: 0, far: Infinity }); } };
  for (const o of upper) scatter(o, 230);
  for (const o of lower) scatter(o, 90);
  const nodes = [];
  const add = (x, y, from) => { nodes.push({ x, y, from, kids: 0, w: 0, age: from < 0 ? 0 : nodes[from].age + 1 }); return nodes.length - 1; };
  const measure = (first) => { for (const p of light) for (let i = first; i < nodes.length; i++) { const d = (nodes[i].x - p.x) ** 2 + (nodes[i].y - p.y) ** 2; if (d < p.far) { p.far = d; p.near = i; } } };
  let at = add(WIDE / 2, TALL, -1);
  for (let i = 1; i <= 19; i++) at = add(WIDE / 2 + lean * (i / 19) ** 2 + Math.sin(i / 4) * 4, TALL - i * STEP, at);
  // The great limbs come first, outermost and lowest, and later ones fork from whichever is closest below.
  // Every tree forks differently, and nothing radiates from a single point.
  const order = rnd() < 0.5 ? [0, 8, 2, 6, 4, 1, 7, 3, 5] : [8, 0, 6, 2, 4, 7, 1, 5, 3];
  for (const o of [...order.map((i) => upper[i]), ...lower]) {
    let from = 0; let best = Infinity;
    for (let i = 9; i < nodes.length; i++) {
      const n = nodes[i]; const up = n.y - o.y;
      const outward = (o.x - WIDE / 2) * (o.x - n.x) >= 0 ? 0 : 260;
      const cost = Math.hypot(n.x - o.x, up * 0.8) + (up < 34 ? 400 : 0) + outward + n.age * 0.9;
      if (cost < best) { best = cost; from = i; }
    }
    const a = nodes[from]; const p = nodes[Math.max(0, a.from)];
    const far = Math.hypot(o.x - a.x, o.y - a.y);
    const n = Math.max(3, Math.round(far / STEP * 0.8));
    const push = far * 0.38; const d = Math.hypot(a.x - p.x, a.y - p.y) || 1; // Leave along the parent's direction, then turn.
    const c = { x: a.x + ((a.x - p.x) / d) * push + (o.x - a.x) * 0.22, y: a.y + ((a.y - p.y) / d) * push * 0.8 };
    const wave = (rnd() - 0.5) * far * 0.09;
    for (let i = 1; i <= n; i++) {
      const t = (i / n) * 0.86; const u = 1 - t; const w = Math.sin(t * Math.PI * 2) * wave;
      from = add(u * u * a.x + 2 * u * t * c.x + t * t * o.x, u * u * a.y + 2 * u * t * c.y + t * t * o.y + w, from);
    }
  }
  measure(0);
  for (let round = 0; round < 60 && light.length; round++) {
    const pull = new Map();
    for (const p of light) {
      if (p.far > REACH ** 2) continue;
      const n = nodes[p.near]; const d = Math.sqrt(p.far) || 1; const v = pull.get(p.near) ?? [0, 0];
      v[0] += (p.x - n.x) / d; v[1] += (p.y - n.y) / d; pull.set(p.near, v);
    }
    const first = nodes.length;
    for (const [i, [vx, vy]] of pull) {
      if (nodes[i].kids > 2) continue;
      const x = vx + (rnd() - 0.5) * 0.5; const y = vy + (rnd() - 0.5) * 0.5; const d = Math.hypot(x, y) || 1;
      nodes[i].kids++;
      add(nodes[i].x + (x / d) * STEP, nodes[i].y + (y / d) * STEP, i);
    }
    if (nodes.length === first) break;
    measure(first);
    for (let i = light.length; i--;) if (light[i].far < TAKEN ** 2) light.splice(i, 1);
  }
  const kids = nodes.map(() => []);
  nodes.forEach((n, i) => { if (n.from >= 0) kids[n.from].push(i); });
  for (let pass = 0; pass < 4; pass++) for (let i = 1; i < nodes.length; i++) { // Take the jitter out.
    const n = nodes[i]; const p = nodes[n.from]; const k = kids[i];
    if (!k.length) continue;
    const kx = k.reduce((t, j) => t + nodes[j].x, 0) / k.length; const ky = k.reduce((t, j) => t + nodes[j].y, 0) / k.length;
    n.x = n.x * 0.5 + (p.x + kx) * 0.25; n.y = n.y * 0.5 + (p.y + ky) * 0.25;
  }
  // A branch is as thick as everything it carries.
  const carries = nodes.map(() => 0);
  for (let i = nodes.length; i--;) { const c = carries[i] || 1; nodes[i].w = c; if (nodes[i].from >= 0) carries[nodes[i].from] += c; }
  const most = nodes[0].w;
  for (const n of nodes) n.w = 0.42 + 17 * (n.w / most) ** 0.6;
  const tips = nodes.map((_, i) => i).filter((i) => !carries[i]);
  const oldest = Math.max(...nodes.map((n) => n.age));
  // Places to hang open pages: spread out, on the underside and edges where they can be seen.
  const spots = [];
  for (let gap = 112; gap > 40 && spots.length < 14; gap -= 12) for (const i of tips) { const n = nodes[i]; if (spots.length < 14 && n.y > 60 && n.y < TALL - 80 && spots.every((s) => Math.hypot(s.x - n.x, s.y - n.y) > gap)) spots.push(n); }
  spots.sort((a, b) => Math.abs(a.x - WIDE / 2) - Math.abs(b.x - WIDE / 2));
  const leaves = tips.flatMap((i) => Array.from({ length: 5 }, () => { const a = rnd() * Math.PI * 2; const d = rnd() * 8; return { x: nodes[i].x + Math.cos(a) * d, y: nodes[i].y + Math.sin(a) * d * 0.8, r: 0.7 + rnd() * 1.15, a: rnd() * Math.PI, tone: Math.floor(rnd() * 3), age: nodes[i].age }; }));
  return { nodes, leaves, spots, oldest };
}

const grown = new Map();
export function treeFor(seed) {
  if (!grown.has(seed)) grown.set(seed, grow(seed));
  return grown.get(seed);
}

/** How the crown sits over the command field. */
/** `above` is how far down the space is already taken. */
export function placeTree(width, ground, above = 26) {
  const scale = Math.min((width * 0.94) / WIDE, (ground - above) / TALL, 1.05);
  return { scale, left: width / 2 - (WIDE / 2) * scale, top: ground - TALL * scale };
}

/** @param progress 0 to 1, how far it has grown */
export function drawTree(ctx, tree, { scale, left, top }, colours, progress = 1) {
  const now = progress * (tree.oldest + 14);
  ctx.save();
  ctx.translate(left, top);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.strokeStyle = colours.bark;
  for (const n of tree.nodes) {
    if (n.from < 0 || n.age > now) continue;
    const p = tree.nodes[n.from];
    ctx.lineWidth = n.w;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(n.x, n.y); ctx.stroke();
  }
  // The trunk flares where it meets the ground.
  ctx.fillStyle = colours.bark;
  const x = WIDE / 2;
  ctx.beginPath(); ctx.moveTo(x - 34, TALL); ctx.quadraticCurveTo(x - 10, TALL - 5, x - 8, TALL - 46); ctx.lineTo(x + 9, TALL - 46); ctx.quadraticCurveTo(x + 10, TALL - 5, x + 34, TALL); ctx.fill();
  for (const l of tree.leaves) {
    const open = Math.min(1, (now - l.age) / 14);
    if (open <= 0) continue;
    ctx.fillStyle = colours.leaves[l.tone];
    ctx.beginPath(); ctx.ellipse(l.x, l.y, l.r * 1.7 * open, l.r * 0.85 * open, l.a, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

/** Roots run from under the command field to each kept site, tapering as they go. */
export function drawRoots(ctx, from, sites, colours, progress = 1) {
  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.fillStyle = colours.bark;
  const all = new Path2D(); // One shape, so roots that overlap don't darken.
  for (const s of sites) {
    const steps = 40; const line = [];
    const dy = s.y - from.y; const dx = s.x - from.x;
    for (let i = 0; i <= steps * progress; i++) {
      const t = i / steps; const u = 1 - t;
      line.push([u ** 3 * from.x + 3 * u * u * t * (from.x + dx * 0.12) + 3 * u * t * t * (from.x + dx * 0.97) + t ** 3 * s.x, u ** 3 * from.y + 3 * u * u * t * (from.y + dy * 0.6) + 3 * u * t * t * (from.y + dy * 0.42) + t ** 3 * s.y, 2.1 * u + 0.45]);
    }
    const sideOf = (sign) => line.map(([x, y, w], i) => { const [ax, ay] = line[Math.max(0, i - 1)]; const [bx, by] = line[Math.min(line.length - 1, i + 1)]; const d = Math.hypot(bx - ax, by - ay) || 1; return [x - ((by - ay) / d) * w * sign, y + ((bx - ax) / d) * w * sign]; });
    [...sideOf(1), ...sideOf(-1).reverse()].forEach(([x, y], i) => (i ? all.lineTo(x, y) : all.moveTo(x, y)));
    all.closePath();
  }
  ctx.fill(all, 'nonzero');
  ctx.restore();
}

// The sky follows the clock. Lightness, chroma, hue at the top and at the horizon.
const HOURS = [
  [0, [.9, .014, 262], [.955, .009, 240], [.19, .02, 262], [.225, .016, 220]],
  [5, [.91, .02, 290], [.96, .022, 45], [.2, .022, 285], [.25, .024, 35]],
  [8, [.925, .02, 235], [.975, .013, 95], [.21, .02, 240], [.245, .013, 165]],
  [13, [.93, .02, 228], [.978, .008, 165], [.21, .018, 228], [.24, .011, 165]],
  [18, [.915, .022, 310], [.968, .022, 72], [.2, .024, 305], [.25, .018, 65]],
  [21, [.9, .018, 270], [.955, .012, 80], [.19, .023, 270], [.23, .012, 80]],
  [24, [.9, .014, 262], [.955, .009, 240], [.19, .02, 262], [.225, .016, 220]],
];
export function skyAt(date, dark) {
  const h = date.getHours() + date.getMinutes() / 60;
  const i = HOURS.findIndex((x) => x[0] > h);
  const [a, b] = [HOURS[i - 1], HOURS[i]];
  const t = (h - a[0]) / (b[0] - a[0]);
  const mix = (n) => { const [p, q] = [a[n], b[n]]; const turn = ((q[2] - p[2] + 540) % 360) - 180; return `oklch(${p[0] + (q[0] - p[0]) * t} ${p[1] + (q[1] - p[1]) * t} ${(p[2] + turn * t + 360) % 360})`; };
  const day = h >= 6 && h < 19;
  const along = day ? (h - 6) / 13 : ((h + 5) % 24) / 11; // Where the sun or moon has got to.
  return { top: mix(dark ? 3 : 1), low: mix(dark ? 4 : 2), day, x: 0.14 + along * 0.72, y: 1 - Math.sin(Math.PI * Math.min(1, along)) * 0.72 };
}
