// 极简软件渲染：Bedrock 几何 / bbmodel → PNG
// 语义与 Blockbench、Bedrock 一致：骨骼 pivot 旋转、方体自身旋转、每面 UV（含翻面缩放）
import fs from "node:fs";
import { decodePNG, encodePNG } from "./png.mjs";

const DEG = Math.PI / 180;

// ---------- 矩阵（列向量，行主序存 3x3 + 平移） ----------
const I3 = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function mul3(a, b) {
  const r = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
  return r;
}
const apply3 = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

function rotMat(rot) {
  if (!rot) return I3();
  const [rx, ry, rz] = rot.map((d) => Number(d) * DEG);
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const X = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]];
  const Y = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const Z = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  return mul3(mul3(Z, Y), X); // 先 X 后 Y 后 Z
}

// 变换 = 平移 t ∘ 线性 m
const compose = (m1, t1, m2, t2) => {
  // (m1,t1) ∘ (m2,t2)
  return [mul3(m1, m2), add(apply3(m1, t2), t1)];
};
const xf = (m, t, p) => add(apply3(m, p), t);

// ---------- 场景装配 ----------
export function emptyScene() {
  return { bones: [], byName: new Map(), textures: [], textureWidth: 0, textureHeight: 0 };
}

function addBone(scene, bone) {
  scene.bones.push(bone);
  scene.byName.set(bone.name, bone);
}

const FACE_ORDER = ["north", "east", "south", "west", "up", "down"];

const FACE_SHADE = { north: 0.8, south: 0.8, east: 0.65, west: 0.65, up: 1, down: 0.5 };

/** 每面的 4 个角（按 a=0,b=0 / a=1,b=0 / a=1,b=1 / a=0,b=1 顺序） */
function faceCorners(from, to) {
  const [x0, y0, z0] = from;
  const [x1, y1, z1] = to;
  return {
    north: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]],
    south: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]],
    east: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]],
    west: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]],
    up: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
    down: [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]],
  };
}

/**
 * Bedrock 几何 → 场景。这里模拟 YSM 2.6.5 GeoBuilder 的加载变换：
 * 内部渲染空间是 Blockbench 空间，baked 坐标 = X 镜像、旋转 X/Y 取反、pivot X 取反。
 * 所以传入的 Bedrock JSON 必须是 Blockbench 导出的约定（见 build-model.mjs），渲染才与游戏一致。
 */
export function sceneFromBedrock(geoJson, textures) {
  const scene = emptyScene();
  const geo = geoJson["minecraft:geometry"][0];
  const tex = textures[0];
  scene.textures = textures;
  scene.textureWidth = tex.width;
  scene.textureHeight = tex.height;
  const pivotIn = (p) => (p ? [-p[0], p[1], p[2]] : [0, 0, 0]);
  const rotIn = (r) => (r ? [-r[0], -r[1], r[2]] : null);

  for (const b of geo.bones) {
    addBone(scene, {
      name: b.name,
      parent: b.parent || null,
      pivot: pivotIn(b.pivot),
      rotation: rotIn(b.rotation),
      position: [0, 0, 0],
      cubes: (b.cubes || []).map((c) => {
        const inf = c.inflate || 0;
        // Bedrock: x ∈ [origin.x, origin.x+size.x] → YSM 内部: x ∈ [-(origin.x+size.x), -origin.x]
        const from = [-(c.origin[0] + c.size[0]) - inf, c.origin[1] - inf, c.origin[2] - inf];
        const to = [-c.origin[0] + inf, c.origin[1] + c.size[1] + inf, c.origin[2] + c.size[2] + inf];
        const faces = {};
        for (const f of FACE_ORDER) {
          const u = c.uv && c.uv[f];
          if (!u) continue;
          faces[f] = {
            u1: u.uv[0], v1: u.uv[1],
            u2: u.uv[0] + u.uv_size[0], v2: u.uv[1] + u.uv_size[1],
            tex: 0,
            realW: tex.width / geo.description.texture_width,
            realH: tex.height / geo.description.texture_height,
          };
        }
        return { from, to, pivot: c.pivot ? pivotIn(c.pivot) : null, rotation: rotIn(c.rotation), faces };
      }),
    });
  }
  return scene;
}

export function sceneFromBBModel(raw, images) {
  const scene = emptyScene();
  scene.textures = images;
  const elMap = new Map();
  for (const e of raw.elements || []) elMap.set(e.uuid, e);
  const uvScale = (texIndex) => {
    const t = raw.textures[texIndex] || raw.textures[0];
    const img = images[texIndex] || images[0];
    return { sx: img.width / (t.uv_width || img.width), sy: img.height / (t.uv_height || img.height) };
  };

  function convertCube(el) {
    if (el.type === "mesh" || el.visibility === false) return null; // 网格面片 / 隐藏元素不参与对比
    const inf = el.inflate || 0;
    const from = el.from.map((v) => v - inf);
    const to = el.to.map((v) => v + inf);
    const faces = {};
    for (const f of FACE_ORDER) {
      const face = el.faces && el.faces[f];
      if (!face || face.texture === null || face.texture === undefined) continue;
      const uv = face.uv || [0, 0, 0, 0];
      if (Math.abs(uv[2] - uv[0]) * Math.abs(uv[3] - uv[1]) === 0) continue;
      const { sx, sy } = uvScale(face.texture);
      faces[f] = { u1: uv[0] * sx, v1: uv[1] * sy, u2: uv[2] * sx, v2: uv[3] * sy, tex: face.texture };
    }
    return { from, to, pivot: el.origin || null, rotation: el.rotation || null, faces };
  }

  function walk(node, parent) {
    if (typeof node === "string") return;
    if (node.visibility === false) return; // Blockbench 隐藏组不导出
    const bone = {
      name: node.name,
      parent: parent ? parent.name : null,
      pivot: node.origin || [0, 0, 0],
      rotation: node.rotation || null,
      position: [0, 0, 0],
      cubes: [],
    };
    addBone(scene, bone);
    for (const c of node.children || []) {
      if (typeof c === "string") {
        const cube = convertCube(elMap.get(c));
        if (cube) bone.cubes.push(cube);
      } else walk(c, bone);
    }
  }
  for (const n of raw.outliner || []) walk(n, null);
  return scene;
}

// ---------- 动画取样 ----------
function sampleChannel(keys, time) {
  if (keys === undefined || keys === null) return null;
  if (Array.isArray(keys)) return keys.some((v) => typeof v !== "number") ? null : keys;
  if (typeof keys === "object") {
    const times = Object.keys(keys).map(Number).sort((a, b) => a - b);
    if (!times.length) return null;
    const val = (t) => {
      const k = keys[String(t)] ?? keys[t.toFixed(4)] ?? keys[t];
      const v = k && k.post !== undefined ? k.post : k;
      if (v === undefined || v === null) return null;
      if (Array.isArray(v)) return v.some((x) => typeof x !== "number") ? null : v;
      if (typeof v === "number") return [v, v, v];
      return null;
    };
    if (time <= times[0]) return val(times[0]);
    if (time >= times[times.length - 1]) return val(times[times.length - 1]);
    for (let i = 0; i < times.length - 1; i++) {
      if (time >= times[i] && time <= times[i + 1]) {
        const a = val(times[i]), b = val(times[i + 1]);
        if (!a && !b) return null;
        if (!a) return b;
        if (!b) return a;
        const t = (time - times[i]) / (times[i + 1] - times[i] || 1);
        return a.map((v, k2) => v + (b[k2] - v) * t);
      }
    }
  }
  return null;
}

export function poseFromAnimation(anim, time) {
  const pose = new Map();
  for (const [bone, ch] of Object.entries(anim.bones || {})) {
    const p = {};
    for (const c of ["rotation", "position", "scale"]) {
      const v = sampleChannel(ch[c], time);
      if (v) p[c] = v;
    }
    if (Object.keys(p).length) pose.set(bone, p);
  }
  return pose;
}

/**
 * YSM/Bedrock 动画空间 → 本渲染器的 Blockbench 空间：
 * 游戏内 YSM 与几何转换一致，会把动画 rotation 的 X/Y 取反、position 的 X 取反（YSM GeoBuilder）。
 * 只处理数值数组；Molang 字符串通道保持原样（本渲染器不解析表达式）。
 */
export function fromBedrockPose(pose) {
  const out = new Map();
  for (const [bone, p] of pose) {
    const q = { ...p };
    if (Array.isArray(p.rotation) && p.rotation.every((v) => typeof v === "number")) {
      q.rotation = [-p.rotation[0], -p.rotation[1], p.rotation[2]];
    }
    if (Array.isArray(p.position) && p.position.every((v) => typeof v === "number")) {
      q.position = [-p.position[0], p.position[1], p.position[2]];
    }
    out.set(bone, q);
  }
  return out;
}

// 潜行由游戏在模型外额外下移，普通轮盘动作没有该偏移。
export function playerPose(name, anim, time, crouchDrop) {
  const pose = fromBedrockPose(poseFromAnimation(anim, time));
  if (name === "sneaking" || name === "sneak") {
    const root = pose.get("Root") || {};
    const [x, y, z] = root.position || [0, 0, 0];
    pose.set("Root", { ...root, position: [x, y - crouchDrop, z] });
  }
  return pose;
}

// ---------- 渲染 ----------
export function render(scene, opts = {}) {
  const W = opts.width || 480;
  const H = opts.height || 560;
  const yaw = (opts.yaw ?? 180) * DEG;
  const pitch = (opts.pitch ?? 0) * DEG;
  const scale = opts.scale || 10;
  const cx = opts.cx ?? W / 2;
  const cy = opts.cy ?? H * 0.62;
  const pose = opts.pose || new Map();
  const bg = opts.background ?? [28, 30, 36, 255];

  const img = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  for (let i = 0; i < W * H; i++) {
    img.data[i * 4] = bg[0];
    img.data[i * 4 + 1] = bg[1];
    img.data[i * 4 + 2] = bg[2];
    img.data[i * 4 + 3] = bg[3];
  }
  const depth = new Float32Array(W * H).fill(Infinity);

  // 相机：先绕 Y 再绕 X（对模型做反向旋转）
  const camM = mul3(rotMat([pitch / DEG, 0, 0]), rotMat([0, yaw / DEG, 0]));
  const project = (p) => {
    const v = apply3(camM, p);
    return [cx + v[0] * scale, cy - v[1] * scale, -v[2]];
  };

  // 骨骼世界变换
  const world = new Map();
  const worldOf = (bone) => {
    if (world.has(bone.name)) return world.get(bone.name);
    const p = pose.get(bone.name) || {};
    const pivot = bone.pivot;
    const localRot = rotMat(p.rotation ? p.rotation : bone.rotation);
    const localPos = p.position ? p.position : bone.position || [0, 0, 0];
    // 骨骼缩放（只支持数值三元组；Molang 表达式离线不求值）
    const sc = p.scale && p.scale.every((v) => typeof v === "number") ? p.scale : [1, 1, 1];
    const m = sc.every((v) => v === 1) ? localRot : mul3(localRot, [[sc[0], 0, 0], [0, sc[1], 0], [0, 0, sc[2]]]);
    const t = add(apply3(m, mul(pivot, -1)), add(pivot, localPos));
    const parent = bone.parent ? scene.byName.get(bone.parent) : null;
    const out = parent ? compose(...worldOf(parent), m, t) : [m, t];
    world.set(bone.name, out);
    return out;
  };

  const tris = [];
  for (const b of scene.bones) {
    let wm;
    try {
      wm = worldOf(b);
    } catch {
      continue;
    }
    for (const c of b.cubes) {
      // 方体自身旋转
      let cm = I3(), ct = [0, 0, 0];
      if (c.rotation && c.pivot) {
        const r = rotMat(c.rotation);
        cm = r;
        ct = add(apply3(r, mul(c.pivot, -1)), c.pivot);
      }
      const corners = faceCorners(c.from, c.to);
      for (const f of FACE_ORDER) {
        const face = c.faces[f];
        if (!face) continue;
        const quad = corners[f].map((p) => {
          const bp = xf(cm, ct, p);
          return project(xf(wm[0], wm[1], bp));
        });
        // UV 角
        const uv = (u, v) => [u * (face.realW ?? 1), v * (face.realH ?? 1)];
        const uv00 = uv(face.u1, face.v1), uv10 = uv(face.u2, face.v1);
        const uv11 = uv(face.u2, face.v2), uv01 = uv(face.u1, face.v2);
        const tex = scene.textures[face.tex] || scene.textures[0];
        const shade = FACE_SHADE[f];
        tris.push({ v: [quad[0], quad[1], quad[2]], tex, t: [uv00, uv10, uv11], shade });
        tris.push({ v: [quad[0], quad[2], quad[3]], tex, t: [uv00, uv11, uv01], shade });
      }
    }
  }

  // 三角形光栅化（z-buffer，alpha cutout）
  for (const tri of tris) {
    const [p0, p1, p2] = tri.v;
    const minX = Math.max(0, Math.floor(Math.min(p0[0], p1[0], p2[0])));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(p0[0], p1[0], p2[0])));
    const minY = Math.max(0, Math.floor(Math.min(p0[1], p1[1], p2[1])));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(p0[1], p1[1], p2[1])));
    const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
    if (Math.abs(area) < 1e-9) continue;
    const inv = 1 / area;
    const { tex, t: [a, b, c] } = tri;
    // 插值纹理坐标，再逐像素采样。边界限制在当前面的 UV 区间以免取到相邻图块。
    const uMin = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const vMin = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const uMax = Math.min(tex.width - 1, Math.ceil(Math.max(a[0], b[0], c[0])) - 1);
    const vMax = Math.min(tex.height - 1, Math.ceil(Math.max(a[1], b[1], c[1])) - 1);
    if (uMin > uMax || vMin > vMax) continue;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((p1[0] - px) * (p2[1] - py) - (p2[0] - px) * (p1[1] - py)) * inv;
        const w1 = ((p2[0] - px) * (p0[1] - py) - (p0[0] - px) * (p2[1] - py)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.001 || w1 < -0.001 || w2 < -0.001) continue;
        const z = w0 * p0[2] + w1 * p1[2] + w2 * p2[2];
        const idx = y * W + x;
        if (z >= depth[idx]) continue;
        const u = Math.min(uMax, Math.max(uMin, Math.floor(w0 * a[0] + w1 * b[0] + w2 * c[0])));
        const v = Math.min(vMax, Math.max(vMin, Math.floor(w0 * a[1] + w1 * b[1] + w2 * c[1])));
        const offset = (v * tex.width + u) * 4;
        if (tex.data[offset + 3] < 128) continue;
        depth[idx] = z;
        img.data[idx * 4] = tex.data[offset] * tri.shade;
        img.data[idx * 4 + 1] = tex.data[offset + 1] * tri.shade;
        img.data[idx * 4 + 2] = tex.data[offset + 2] * tri.shade;
        img.data[idx * 4 + 3] = 255;
      }
    }
  }
  return img;
}

/** 把多张图横向拼在一起 */
export function tile(images, gap = 6) {
  const W = images.reduce((n, i) => n + i.width, 0) + gap * (images.length - 1);
  const H = Math.max(...images.map((i) => i.height));
  const out = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      out.data[o] = 20; out.data[o + 1] = 20; out.data[o + 2] = 24; out.data[o + 3] = 255;
    }
  }
  let ox = 0;
  for (const img of images) {
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const s = (y * img.width + x) * 4;
        const d = (y * W + ox + x) * 4;
        out.data[d] = img.data[s];
        out.data[d + 1] = img.data[s + 1];
        out.data[d + 2] = img.data[s + 2];
        out.data[d + 3] = 255;
      }
    }
    ox += img.width + gap;
  }
  return out;
}

export { decodePNG, encodePNG, fs };
