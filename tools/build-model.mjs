// bbmodel → Bedrock geometry（YSM 2.6.5，format_version 1.12.0）
import { dominantTexture, round } from "./lib/bbmodel.mjs";

const FACES = ["north", "east", "south", "west", "up", "down"];

function atlasLookup(atlas) {
  const map = new Map();
  atlas.slots.forEach((s) => {
    map.set(s.tex, {
      ...s,
      scaleX: s.w / s.uvW,
      scaleY: s.h / s.uvH,
    });
  });
  return map;
}

function convertUV(face, slot, transparent) {
  const uv = face && Array.isArray(face.uv) ? face.uv : [0, 0, 0, 0];
  const [u1, v1, u2, v2] = uv;
  const out = {
    uv: [round(u1 * slot.scaleX + slot.x), round(v1 * slot.scaleY + slot.y)],
    uv_size: [round((u2 - u1) * slot.scaleX), round((v2 - v1) * slot.scaleY)],
  };
  // 面积 0 的面在源模型里本来就是不画的（零厚度方体的侧棱），
  // Bedrock 没有“不画这个面”，只能丢到一个全透明像素上
  if (out.uv_size[0] === 0 || out.uv_size[1] === 0) {
    if (!transparent) throw new Error("图集未提供透明像素，无法处理零面积面");
    return { uv: [transparent.u, transparent.v], uv_size: [1, 1] };
  }
  return out;
}

// Blockbench 空间（bbmodel）→ Bedrock 几何坐标（YSM 期望的格式，与 Blockbench 的 Bedrock 导出、
// X 取镜像，旋转 X/Y 取反）。
// YSM 的 GeoBuilder 加载时会再做一次反向变换（内部转回 Blockbench 空间），两次抵消后与源模型完全一致。
// 不写 pivot 的 cube 不做旋转，只需镜像位置；pivot 的 X 同样取反。
function toBedrockCube(cube) {
  const out = {
    origin: [round(-(cube.origin[0] + cube.size[0])), round(cube.origin[1]), round(cube.origin[2])],
    size: cube.size.map((v) => round(v)),
    uv: cube.uv,
  };
  if (cube.inflate) out.inflate = cube.inflate;
  if (cube.pivot) {
    out.pivot = [round(-cube.pivot[0]), round(cube.pivot[1]), round(cube.pivot[2])];
    out.rotation = [round(-cube.rotation[0]) || 0, round(-cube.rotation[1]) || 0, round(cube.rotation[2])];
  }
  return out;
}

const toBedrockPivot = (p) => [round(-p[0]), round(p[1]), round(p[2])];
const toBedrockRotation = (r) => [round(-r[0]) || 0, round(-r[1]) || 0, round(r[2])];

function convertCube(el, atlasMap, opts = {}) {
  const transparent = opts.transparent;
  if (el.type === "mesh") {
    const r = opts.meshReplacements?.[el.uuid] ?? opts.meshReplacements?.[el.name] ?? opts.meshReplacement;
    if (!r) throw new Error(`遇到 mesh 元素 ${el.name}，请配置 MESH_REPLACEMENTS 或先转换为方块`);
    const slot = atlasMap.get(r.texture);
    if (!slot) throw new Error(`mesh ${el.name} 替换块缺少贴图槽 ${r.texture}`);
    const faceUV = convertUV({ uv: r.uv }, slot, transparent);
    const faces = {};
    for (const f of FACES) faces[f] = { uv: [...faceUV.uv], uv_size: [...faceUV.uv_size] };
    const cube = toBedrockCube({
      origin: r.from,
      size: [r.to[0] - r.from[0], r.to[1] - r.from[1], r.to[2] - r.from[2]],
      uv: faces,
    });
    if (opts.transform) opts.transform(cube);
    return cube;
  }

  if (!el.from || !el.to) throw new Error(`不支持的元素 ${el.name}（${el.type}）`);
  const from = [...el.from];
  const to = [...el.to];
  // Bedrock 方体尺寸必须 > 0；源模型里的平面（眼、眉、嘴）补 0.05 厚度，
  // 加在 +轴一侧，可见的那一面位置不变
  for (let i = 0; i < 3; i++) if (to[i] === from[i]) to[i] = round(from[i] + 0.05);
  const size = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  if (size.some((s) => s < 0)) throw new Error("cube " + el.name + " 尺寸为负：" + JSON.stringify(size));

  const fallback = dominantTexture(el);
  const faces = {};
  for (const f of FACES) {
    const face = el.faces ? el.faces[f] : null;
    if (face?.rotation) throw new Error(`方块 ${el.name}/${f} 使用旋转 UV，请先展开贴图`);
    if (face?.texture === null && transparent) {
      faces[f] = { uv: [transparent.u, transparent.v], uv_size: [1, 1] };
      continue;
    }
    const tex = face && face.texture !== null && face.texture !== undefined ? face.texture : fallback;
    const slot = atlasMap.get(Number(tex));
    if (!slot) throw new Error("元素 " + el.name + " 的 " + f + " 面引用了未知贴图槽 " + tex);
    if (face?.uv?.some((v, i) => v < -0.001 || v > (i % 2 ? slot.uvH : slot.uvW) + 0.001)) {
      throw new Error(`方块 ${el.name}/${f} 的 UV 超出贴图槽 ${tex}，请检查 uvW / uvH`);
    }
    faces[f] = convertUV(face, slot, transparent);
  }

  const rawCube = { origin: [...from], size, uv: faces };
  if (el.inflate) rawCube.inflate = el.inflate;
  if (el.rotation && el.rotation.some((r) => r !== 0)) {
    rawCube.pivot = [...el.origin];
    rawCube.rotation = [...el.rotation];
  }
  const cube = toBedrockCube(rawCube);
  if (opts.transform) opts.transform(cube);
  return cube;
}

/**
 * @param {object} model loadBBModel 结果
 * @param {object} opts { atlas, rename, drop, add, meshReplacement, transform, transformPivot, transparent, identifier, bounds }
 */
export function convertGeometry(model, opts) {
  const atlasMap = atlasLookup(opts.atlas);
  const rename = opts.rename || {};
  const drop = new Set(opts.drop || []);
  const bones = [];
  const nameMap = new Map();

  const finalName = (n) => Object.hasOwn(rename, n) ? rename[n] : n;

  // 先分配最终名字，便于建立父子关系
  for (const b of model.bones) {
    if (drop.has(b.name)) continue;
    nameMap.set(b.name, finalName(b.name));
  }

  for (const b of model.bones) {
    if (drop.has(b.name)) continue;
    const bedrockPivot = toBedrockPivot(b.pivot);
    const bone = {
      name: nameMap.get(b.name),
      pivot: opts.transformPivot ? opts.transformPivot(bedrockPivot) : bedrockPivot,
    };
    // Bedrock 几何的根骨骼不写 parent；YSM 按字符串解析，parent:null 会整包报 type_error.302
    if (b.parent && drop.has(b.parent)) throw new Error(`删除 ${b.parent} 会使 ${b.name} 丢失父级`);
    if (b.parent) bone.parent = nameMap.get(b.parent);
    if (b.rotation && b.rotation.some((r) => r !== 0)) bone.rotation = toBedrockRotation(b.rotation);
    const cubes = (b.cubes || []).map((el) => convertCube(el, atlasMap, opts));
    if (cubes.length) bone.cubes = cubes;
    bones.push(bone);
  }

  for (const extra of opts.add || []) {
    const bone = { name: extra.name, pivot: [...extra.pivot] };
    if (extra.parent) bone.parent = finalName(extra.parent);
    bones.push(bone);
  }

  const geo = {
    description: {
      identifier: opts.identifier || "geometry.unknown",
      texture_width: opts.atlas.textureWidth,
      texture_height: opts.atlas.textureHeight,
      visible_bounds_width: (opts.bounds && opts.bounds.width) || 4,
      visible_bounds_height: (opts.bounds && opts.bounds.height) || 3,
      visible_bounds_offset: (opts.bounds && opts.bounds.offset) || [0, 1.5, 0],
    },
    bones,
  };
  return { format_version: "1.12.0", "minecraft:geometry": [geo] };
}
