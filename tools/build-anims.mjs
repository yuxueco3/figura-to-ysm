// bbmodel 动画 → Bedrock 动画（YSM 2.6.5）
// 状态动画用 YSM 内置状态名，由引擎内置主状态机播放（与 04_kongfu / 07_jk 等官方包一致）
import fs from "node:fs";
import path from "node:path";
import { num, round } from "./lib/bbmodel.mjs";

const CHANNELS = ["rotation", "position", "scale"];

export function collectChannels(anim, opts) {
  const lengthScale = opts.lengthScale ?? 1;
  if (!Number.isFinite(lengthScale) || lengthScale <= 0) throw new Error(`动画 ${anim.name} 的 lengthScale 必须是正数`);
  const rename = opts.rename || {};
  const drop = new Set(opts.drop || []);
  const bones = new Map();
  let keyframes = 0;
  let skipped = 0;

  for (const [id, an] of Object.entries(anim.animators || {})) {
    if (!an.keyframes?.length) continue;
    const source = opts.boneNames?.get(id) ?? an.name;
    if (drop.has(source)) {
      skipped += an.keyframes.length;
      continue;
    }
    const bone = Object.hasOwn(rename, source) ? rename[source] : source;
    for (const kf of an.keyframes) {
      if (!CHANNELS.includes(kf.channel) || !bone) throw new Error(`动画 ${anim.name} 不支持 ${source ?? id}.${kf.channel}`);
      if (kf.interpolation && !["linear", "catmullrom"].includes(kf.interpolation)) {
        throw new Error(`动画 ${anim.name}/${source} 不支持 ${kf.interpolation} 插值`);
      }
      keyframes++;
      if (!kf.data_points || kf.data_points.length !== 1) {
        throw new Error(`动画 ${anim.name} 的 ${an.name}.${kf.channel} 有 ${kf.data_points && kf.data_points.length} 个数据点`);
      }
      const dp = kf.data_points[0];
      const val = [num(dp.x), num(dp.y), num(dp.z)];
      if (!bones.has(bone)) bones.set(bone, new Map());
      const ch = bones.get(bone);
      if (!ch.has(kf.channel)) ch.set(kf.channel, new Map());
      const time = round(kf.time * lengthScale, 4);
      // 同一时间点重复时以最后一次为准
      ch.get(kf.channel).set(time, { val, lerp: kf.interpolation === "catmullrom" ? "catmullrom" : "linear" });
    }
  }
  return { bones, keyframes, skipped };
}

export function serializeChannel(map, scale) {
  const times = [...map.keys()].sort((a, b) => a - b);
  const anyCatmull = times.some((t) => map.get(t).lerp === "catmullrom");
  const out = {};
  for (const t of times) {
    const { val, lerp } = map.get(t);
    const v = scale != null ? val.map((x) => (typeof x === "number" ? round(x * scale, 5) : x)) : val;
    if (anyCatmull && lerp === "catmullrom") out[t.toFixed(4)] = { post: v, lerp_mode: "catmullrom" };
    else out[t.toFixed(4)] = v;
  }
  return out;
}

/** 把一个源动画转成 Bedrock 动画体 */
export function convertAnim(anim, opts = {}) {
  const { bones, keyframes, skipped } = collectChannels(anim, opts);
  const length = anim.length || 0;
  const scale = opts.valueScale || {};
  const outBones = {};
  for (const [bone, ch] of bones) {
    const b = {};
    for (const c of CHANNELS) {
      if (!ch.has(c)) continue;
      b[c] = serializeChannel(ch.get(c), scale[c] ?? 1);
    }
    outBones[bone] = b;
  }
  const bed = { loop: opts.loop ?? (anim.loop === "hold" ? "hold_on_last_frame" : anim.loop === "loop") };
  if (length > 0) bed.animation_length = round(length * (opts.lengthScale ?? 1), 5);
  if (Object.keys(outBones).length) bed.bones = outBones;
  if (opts.soundEffects) bed.sound_effects = opts.soundEffects;
  return { bed, stats: { keyframes, skipped, bones: Object.keys(outBones).length } };
}

/** 把时间键按数值排序（JS 对象会把 "0"/"1" 这类整数键排到前面） */
export function normalizeAnim(anim) {
  const out = { ...anim };
  if (anim.bones) {
    out.bones = {};
    for (const [bone, channels] of Object.entries(anim.bones)) {
      const c = {};
      for (const [chan, keys] of Object.entries(channels)) {
        if (keys && typeof keys === "object" && !Array.isArray(keys)) {
          const sorted = {};
          const entries = Object.entries(keys).sort((a, b) => Number(a[0]) - Number(b[0]));
          for (const [k, v] of entries) sorted[Number(k).toFixed(4)] = v;
          c[chan] = sorted;
        } else c[chan] = keys;
      }
      out.bones[bone] = c;
    }
  }
  return out;
}

export function buildMainAnimations(cfg, model) {
  const animations = Object.create(null);
  const report = [];
  let totalSource = 0, totalSkipped = 0;

  const boneNames = new Map(model.bones.map((b) => [b.uuid, b.name]));
  const states = cfg.STATE_MAP ?? model.animations.map(({ name }) => ({ src: name, name }));
  for (const m of states) {
    if (!m.name || Object.hasOwn(animations, m.name)) throw new Error(`动画目标名为空或重复 ${m.name}`);
    const src = model.animations.find((a) => a.name === m.src);
    if (!src) throw new Error("缺少源动画 " + m.src);
    const { bed, stats } = convertAnim(src, {
      rename: cfg.BONE_RENAME,
      boneNames,
      drop: [...cfg.BONE_DELETE, ...(m.drop || [])],
      loop: m.loop,
      lengthScale: m.lengthScale,
      valueScale: m.valueScale,
      soundEffects: m.soundEffects,
    });
    animations[m.name] = bed;
    totalSource += stats.keyframes;
    totalSkipped += stats.skipped;
    report.push(`${m.src} → ${m.name}（${stats.bones} 骨骼/${stats.keyframes} 帧，跳过 ${stats.skipped} 帧）`);
  }

  for (const plugin of cfg.plugins) plugin.animate?.(animations, model, cfg);
  animations.idle ??= { loop: true };

  for (const [k, v] of Object.entries(animations)) animations[k] = normalizeAnim(v);

  return {
    json: { format_version: "1.8.0", animations },
    report,
    stats: { sourceKeyframes: totalSource, skippedKeyframes: totalSkipped, animations: Object.keys(animations).length },
  };
}

// 每个动作独占一行，便于查看单个动作的改动。
export function animationJSON({ format_version, animations }) {
  const lines = Object.entries(animations).map(([name, anim]) => `    ${JSON.stringify(name)}: ${JSON.stringify(anim)}`);
  return `{\n  "format_version": ${JSON.stringify(format_version)},\n  "animations": {\n${lines.join(",\n")}\n  }\n}\n`;
}

export function writeAnimations(cfg, model) {
  const dir = path.join(cfg.OUT, "animations");
  fs.mkdirSync(dir, { recursive: true });
  const main = buildMainAnimations(cfg, model);
  const extra = { format_version: "1.8.0", animations: Object.create(null) };
  for (const name of cfg.EXTRA) {
    if (!main.json.animations[name] || name === "idle") throw new Error(`无效的轮盘动画 ${name}`);
    extra.animations[name] = main.json.animations[name];
  }
  // 额外动画只放在 extra.animation.json 里，避免同名动画在两个文件中重复注册
  for (const n of Object.keys(extra.animations)) delete main.json.animations[n];
  fs.writeFileSync(path.join(dir, "main.animation.json"), animationJSON(main.json));
  fs.writeFileSync(path.join(dir, "extra.animation.json"), animationJSON(extra));
  return main;
}
