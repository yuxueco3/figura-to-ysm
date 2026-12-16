// bbmodel 读取与扁平化
import fs from "node:fs";
import path from "node:path";

export function loadBBModel(file, opts = {}) {
  const includeHidden = new Set(opts.includeHidden || []);
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  // Blockbench 5 将组属性保存在 groups，outliner 只记录 UUID 和层级。
  const groups = new Map((raw.groups || []).map((g) => [g.uuid, g]));
  const elements = new Map();
  for (const e of raw.elements || []) elements.set(e.uuid, e);

  const bones = []; // 扁平列表，顺序 = 树的深度优先顺序
  const byName = new Map();
  // Blockbench 里隐藏的组 / 元素（visibility === false）只是编辑期的备用件，不参与导出
  const hidden = { groups: [], cubes: 0 };
  const countCubes = (node) => {
    if (typeof node === "string") return 1;
    return (node.children || []).reduce((n, c) => n + countCubes(c), 0);
  };

  function walk(node, parent, forceInclude = false) {
    if (typeof node === "string") {
      // 直接挂在 outliner 里的裸 cube，没有所属组
      const el = elements.get(node);
      if (!el) throw new Error("outliner 引用了不存在的元素 " + node);
      if (el.visibility === false && !forceInclude) {
        hidden.cubes++;
        return;
      }
      const host = ensureImplicitBone(parent);
      host.cubes.push(el);
      return;
    }
    if (groups.has(node.uuid)) node = { ...groups.get(node.uuid), ...node };
    if (!node.name) throw new Error(`无法读取骨骼 ${node.uuid} 的名称`);
    if (node.visibility === false) {
      if (!includeHidden.has(node.name)) {
        hidden.groups.push(parent ? parent.name + "/" + node.name : node.name);
        hidden.cubes += countCubes(node);
        return;
      }
      // 显式保留隐藏组时也包含组内的隐藏元素。
      forceInclude = true;
    }
    const bone = {
      uuid: node.uuid,
      name: node.name,
      parent: parent ? parent.name : null,
      pivot: node.origin || [0, 0, 0],
      rotation: node.rotation || null,
      cubes: [],
      children: [],
      raw: node,
    };
    if (byName.has(bone.name)) throw new Error("骨骼重名：" + bone.name);
    bones.push(bone);
    byName.set(bone.name, bone);
    if (parent) parent.children.push(bone);
    for (const c of node.children || []) walk(c, bone, forceInclude);
  }

  // outliner 里可能出现不属于任何组的 cube，这里临时造一个组
  let implicitParent = null;
  function ensureImplicitBone(parent) {
    if (parent) return parent;
    if (!implicitParent) {
      implicitParent = {
        uuid: "__implicit__",
        name: "__implicit__",
        parent: null,
        pivot: [0, 0, 0],
        rotation: null,
        cubes: [],
        children: [],
      };
      bones.push(implicitParent);
      byName.set("__implicit__", implicitParent);
    }
    return implicitParent;
  }

  for (const node of raw.outliner || []) walk(node, null);

  return {
    raw,
    elements,
    bones,
    byName,
    hidden,
    textures: raw.textures || [],
    animations: raw.animations || [],
    source: file,
  };
}

/** 取贴图的 data URL 内容 */
export function textureDataURL(tex, modelFile) {
  const src = tex.source || "";
  const m = /^data:image\/png;base64,(.*)$/s.exec(src);
  if (m) return Buffer.from(m[1], "base64");
  const file = tex.relative_path || tex.path || tex.name;
  if (modelFile && /\.png$/i.test(file)) return fs.readFileSync(path.resolve(path.dirname(modelFile), file));
  throw new Error(`贴图 ${tex.name} 缺少内嵌 PNG 或外部 PNG 路径`);
}

/** 元素的“主贴图”序号：取出现次数最多的非空值 */
export function dominantTexture(el) {
  const counts = new Map();
  for (const f of Object.values(el.faces || {})) {
    const t = f.texture;
    if (t === null || t === undefined) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  if (!counts.size) return 0;
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** 深度优先遍历骨骼 */
export function walkBones(bones, fn) {
  for (const b of bones) fn(b);
}

export const num = (v) => {
  // bbmodel 里的关键帧值可能是字符串表达式，带换行/空格
  if (typeof v === "number") return v;
  const n = Number(String(v).trim());
  if (Number.isFinite(n)) return n;
  return String(v).trim(); // Molang 表达式原样保留
};

export const round = (v, d = 5) => (typeof v === "number" ? Number(v.toFixed(d)) : v);
