// 结构 / 引用 / UV / Molang 白名单校验
import fs from "node:fs";
import path from "node:path";
import { decodePNG } from "./lib/png.mjs";

const readJSON = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const exists = (p) => fs.existsSync(p);

function collectMolangCalls(text) {
  const calls = new Set();
  for (const m of text.matchAll(/\b(ysm|ctrl|query|q|math)\.[A-Za-z_][A-Za-z0-9_]*/g)) calls.add(m[0]);
  return calls;
}

/** 去掉注释与字符串，便于做括号/三目计数 */
function stripMolang(text) {
  return text.replace(/'[^']*'|"[^"]*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (token) => token.startsWith("/") ? " " : "''");
}

export function checkMolangText(name, text) {
  const out = [];
  const s = stripMolang(text);
  if (/\bctrl\.ride\b(?!\s*\()|\bctrl\.ride\s*\(\s*\)/i.test(s)) {
    out.push(`${name}：ctrl.ride 需要参数，判断是否骑乘请使用 q.is_riding`);
  }
  let depth = 0;
  for (const ch of s) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    if (depth < 0) {
      out.push(`${name}：} 多于 {`);
      depth = 0;
    }
  }
  if (depth !== 0) out.push(`${name}：花括号不平衡（差 ${depth}）`);
  const q = (s.match(/\?/g) || []).length;
  const c = (s.match(/:/g) || []).length;
  if (q !== c) out.push(`${name}：三目运算符 ? (${q}) 与 : (${c}) 数量不一致`);
  return out;
}

const KNOWN_HOOKS = new Set([
  "@player_init",
  "@player_update",
  "@player_ctrl_main",
  "@player_ctrl_pre_main",
  "@player_ctrl_parallel_5",
  "@player_ctrl_parallel_6",
  "@player_ctrl_pre_parallel_3",
  "@player_ctrl_use",
  "@player_ctrl_swing",
  "@sync",
]);

function deepStrings(obj, out = []) {
  if (typeof obj === "string") out.push(obj);
  else if (Array.isArray(obj)) obj.forEach((v) => deepStrings(v, out));
  else if (obj && typeof obj === "object") Object.values(obj).forEach((v) => deepStrings(v, out));
  return out;
}

/** YSM 的 nlohmann 解析器不接受 null 出现在期望字符串/数字的位置（如骨骼 parent），先自查一遍 */
function deepNulls(obj, at = "", out = []) {
  if (obj === null) out.push(at || "/");
  else if (Array.isArray(obj)) obj.forEach((v, i) => deepNulls(v, `${at}/${i}`, out));
  else if (obj && typeof obj === "object") for (const [k, v] of Object.entries(obj)) deepNulls(v, `${at}/${k}`, out);
  return out;
}

export function verify(cfg) {
  const problems = [];
  const P = (msg) => problems.push(msg);
  const mainPath = path.join(cfg.OUT, "models/main.json");
  const armPath = path.join(cfg.OUT, "models/arm.json");
  const manifestPath = path.join(cfg.OUT, "ysm.json");
  const imagePath = path.join(cfg.OUT, "textures/default.png");
  for (const file of [mainPath, armPath, manifestPath, imagePath]) if (!exists(file)) P(`缺少文件 ${file}`);
  if (problems.length) return problems;
  const ysm = readJSON(manifestPath);
  if (ysm.spec !== 2 || !ysm.files?.player || !ysm.properties) return ["ysm.json 缺少 spec 2、files.player 或 properties"];
  const texturePath = (t) => typeof t === "string" ? t : t?.uv;
  const image = decodePNG(fs.readFileSync(imagePath));
  if (image.width !== cfg.MAIN_ATLAS.width || image.height !== cfg.MAIN_ATLAS.height) P("主贴图尺寸与图集不一致");
  const main = readJSON(mainPath);
  const geo = main["minecraft:geometry"][0];
  // ---- 通用几何检查（主模型 / 手臂 / 载具 / 投掷物）----
  const models = {
    main: { json: main, dims: [cfg.MAIN_ATLAS.textureWidth, cfg.MAIN_ATLAS.textureHeight] },
    arm: { json: readJSON(armPath), dims: [cfg.MAIN_ATLAS.textureWidth, cfg.MAIN_ATLAS.textureHeight] },
  };
  const attachments = [...(ysm.files.vehicles || []), ...(ysm.files.projectiles || [])];
  const attachmentAnimations = [];
  for (const v of attachments) {
    const file = path.join(cfg.OUT, v.model);
    const texture = path.join(cfg.OUT, texturePath(v.texture) ?? "textures/default.png");
    if (!exists(file) || !exists(texture)) continue;
    const { width, height } = decodePNG(fs.readFileSync(texture));
    models[v.model] = { json: readJSON(file), dims: [width, height] };
    if (v.animation) attachmentAnimations.push({ file: path.join(cfg.OUT, v.animation), model: v.model });
  }
  const modelBones = new Map();
  let uvCount = 0;
  for (const [key, m] of Object.entries(models)) {
    const g = m.json["minecraft:geometry"][0];
    const names = new Set(g.bones.map((b) => b.name));
    modelBones.set(key, names);
    if (names.size !== g.bones.length) P(`${key}：骨骼名重复`);
    for (const b of g.bones) {
      if (b.parent && !names.has(b.parent)) P(`${key}：骨骼 ${b.name} 的父级 ${b.parent} 不存在`);
    }
    const [tw, th] = m.dims;
    if (g.description.texture_width !== tw || g.description.texture_height !== th) P(`${key}：模型声明的贴图尺寸与图集不一致`);
    for (const b of g.bones) {
      for (const c of b.cubes || []) {
        if (!c.uv) {
          P(`${key}：cube 缺少 uv（骨骼 ${b.name}）`);
          continue;
        }
        for (const [face, f] of Object.entries(c.uv)) {
          uvCount++;
          const [u, v] = f.uv;
          const [su, sv] = f.uv_size;
          const xs = [u, u + su];
          const ys = [v, v + sv];
          if (Math.min(...xs) < -0.001 || Math.max(...xs) > tw + 0.001) P(`${key}：UV 越界 u ${b.name}/${face} ${JSON.stringify(xs)} > ${tw}`);
          if (Math.min(...ys) < -0.001 || Math.max(...ys) > th + 0.001) P(`${key}：UV 越界 v ${b.name}/${face} ${JSON.stringify(ys)} > ${th}`);
        }
      }
    }
  }

  // ---- 第一人称手臂 rig（model.arm，2.6.5 必填）----
  const armGeo = models.arm.json["minecraft:geometry"][0];
  const armBones = modelBones.get("arm");
  for (const name of ["LeftArm", "LeftForeArm", "LeftHandLocator", "RightArm", "RightForeArm", "RightHandLocator"]) {
    if (!armBones.has(name)) P("手臂模型缺少骨骼 " + name);
  }
  for (const [name, sign] of [["LeftArm", 1], ["RightArm", -1]]) {
    const b = armGeo.bones.find((x) => x.name === name);
    if (!b) continue;
    const want = [sign * cfg.ARM_RIG.shoulder[0], cfg.ARM_RIG.shoulder[1], cfg.ARM_RIG.shoulder[2]];
    if (b.pivot.some((v, i) => Math.abs(v - want[i]) > 1e-6)) {
      P(`手臂 ${name} 肩枢轴 ${JSON.stringify(b.pivot)}，期望 ${JSON.stringify(want)}`);
    }
  }
  if (!armGeo.bones.some((b) => (b.cubes || []).length)) P("手臂模型没有立方体（第一人称会不可见）");
  if (armGeo.description.texture_width !== cfg.MAIN_ATLAS.textureWidth) P("手臂模型贴图宽度与主图集不一致");
  if (armGeo.description.texture_height !== cfg.MAIN_ATLAS.textureHeight) P("手臂模型贴图高度与主图集不一致");

  // 动画引用的骨骼必须存在（每个动画文件对应各自的几何）
  const animFiles = [
    { file: path.join(cfg.OUT, "animations/main.animation.json"), model: "main" },
    { file: path.join(cfg.OUT, "animations/extra.animation.json"), model: "main" },
    { file: path.join(cfg.OUT, "animations/arm.animation.json"), model: "arm" },
    { file: path.join(cfg.OUT, "animations/fp.arm.animation.json"), model: "arm" },
    ...attachmentAnimations,
  ];
  for (const { file, model } of animFiles) {
    if (!exists(file)) {
      P("缺少动画文件 " + file);
      continue;
    }
    const names = modelBones.get(model);
    const j = readJSON(file);
    for (const [name, a] of Object.entries(j.animations)) {
      for (const bone of Object.keys(a.bones || {})) {
        if (!names.has(bone)) P(`${path.basename(file)}：动画 ${name} 引用不存在的骨骼 ${bone}`);
      }
      for (const [ch, val] of Object.entries(a.bones || {})) {
        for (const [chan, keys] of Object.entries(val)) {
          if (!["rotation", "position", "scale"].includes(chan)) P(`动画 ${name}/${ch} 有未知通道 ${chan}`);
          if (keys && typeof keys === "object" && !Array.isArray(keys)) {
            const times = Object.keys(keys).map(Number);
            if (times.some((t) => Number.isNaN(t))) P(`动画 ${name}/${ch}.${chan} 时间键非数字`);
            const sorted = [...times].sort((a, b) => a - b);
            if (times.join() !== sorted.join()) P(`动画 ${name}/${ch}.${chan} 时间键未排序`);
          }
        }
      }
    }
  }

  // ysm.json 引用
  const refs = [];
  const player = ysm.files.player;
  Object.values(player.model || {}).forEach((v) => refs.push(v));
  Object.values(player.animation || {}).forEach((v) => refs.push(v));
  if (!player.texture?.length) P("ysm.json 缺少玩家贴图");
  (player.texture || []).forEach((t) => refs.push(texturePath(t)));
  for (const v of attachments) {
    if (v.model) refs.push(v.model);
    if (v.animation) refs.push(v.animation);
    if (v.texture) refs.push(texturePath(v.texture));
  }
  for (const r of refs) if (!r || !exists(path.join(cfg.OUT, r))) P("ysm.json 引用了不存在的文件 " + r);

  // 2.6.5 必填项：玩家主模型 + 第一人称手臂
  if (!player.model || !player.model.main) P("ysm.json 缺少 files.player.model.main");
  if (!player.model || !player.model.arm) P("ysm.json 缺少 files.player.model.arm（2.6.5 必填，缺失会整包报 player-arm-model）");
  for (const key of ["main", "extra", "arm", "fp_arm"]) {
    if (!(player.animation || {})[key]) P("ysm.json 缺少 files.player.animation." + key);
  }

  // 轮盘引用的动画必须存在，且同一个动画集内不能重名（fp_arm 是独立动画集）
  const allAnimNames = new Set();
  const perFile = new Map();
  for (const { file, model } of animFiles) {
    if (model !== "main" || !exists(file)) continue;
    const names = Object.keys(readJSON(file).animations);
    for (const n of names) {
      if (perFile.has(n)) P(`动画名在 ${path.basename(perFile.get(n))} 与 ${path.basename(file)} 中重复：${n}`);
      perFile.set(n, file);
      allAnimNames.add(n);
    }
  }
  const walkExtra = (map) => {
    for (const [k, v] of Object.entries(map || {})) {
      if (k.startsWith("#")) continue;
      if (typeof v === "string" && v.startsWith("#")) continue;
      if (!allAnimNames.has(k)) P("额外动画缺少动画名 " + k);
    }
  };
  walkExtra(ysm.properties.extra_animation);
  for (const c of ysm.properties.extra_animation_classify || []) walkExtra(c.extra_animation);

  // Molang 文件：文件命名 + 语法结构 + 白名单
  const fnDir = path.join(cfg.OUT, "functions");
  const fnTexts = [];
  if (exists(fnDir)) {
    for (const f of fs.readdirSync(fnDir)) {
      if (!f.endsWith(".molang")) {
        P("functions 目录里有非 .molang 文件：" + f);
        continue;
      }
      const text = fs.readFileSync(path.join(fnDir, f), "utf8");
      fnTexts.push(text);
      problems.push(...checkMolangText(f, text));
      const m = /@([a-z0-9_]+)\.molang$/i.exec(f);
      if (m && !KNOWN_HOOKS.has("@" + m[1])) P(`未知的函数钩子：${f} → @${m[1]}`);
    }
  }

  // Molang 白名单，拒绝不支持或未收录的名称
  const whitelistPath = new URL("./molang-2.6.5.json", import.meta.url);
  if (exists(whitelistPath)) {
    const wl = readJSON(whitelistPath);
    const allowed = new Set([
      ...(wl.ysm_queries || []),
      ...(wl.ysm_actions || []),
      ...(wl.ctrl_predicates || []),
      ...(wl.ctrl_actions || []),
      ...(wl.ctrl_constants || []),
    ]);
    const banned = new Set(wl.not_in_2_6_5 || []);
    const texts = [];
    for (const { file } of animFiles) if (exists(file)) texts.push(...deepStrings(readJSON(file)));
    texts.push(...fnTexts);
    for (const c of ysm.properties.extra_animation_buttons || [])
      for (const form of c.config_forms || []) if (form.value) texts.push(form.value);
    const used = new Set();
    for (const t of texts) for (const call of collectMolangCalls(t)) used.add(call);
    for (const u of used) {
      if (banned.has(u)) P("使用了 2.6.5 不支持的 Molang：" + u);
      if ((u.startsWith("ysm.") || u.startsWith("ctrl.")) && !allowed.has(u)) P("Molang 不在 2.6.5 白名单：" + u);
    }
  }

  // null 值自查：nlohmann 解析器遇到应填字符串/数字的 null 会整包失败（如 bones[].parent）
  const jsonFiles = [
    path.join(cfg.OUT, "ysm.json"),
    ...["models", "animations", "lang"].flatMap((dir) => {
      const d = path.join(cfg.OUT, dir);
      return exists(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".json")).map((f) => path.join(d, f)) : [];
    }),
  ];
  for (const f of jsonFiles) {
    if (!exists(f)) continue;
    for (const at of deepNulls(readJSON(f))) P(`${path.relative(cfg.OUT, f)} 有 null 值：${at}（YSM 解析会报 type_error.302）`);
  }

  // 统计
  const stats = {
    bones: geo.bones.length,
    cubes: geo.bones.reduce((n, b) => n + (b.cubes ? b.cubes.length : 0), 0),
    armBones: armGeo.bones.length,
    armCubes: armGeo.bones.reduce((n, b) => n + (b.cubes ? b.cubes.length : 0), 0),
    uvFaces: uvCount,
    animations: Object.fromEntries(
      animFiles
        .filter(({ file }) => exists(file))
        .map(({ file }) => [path.basename(file), Object.keys(readJSON(file).animations).length]),
    ),
  };
  verify.stats = stats;
  return problems;
}
