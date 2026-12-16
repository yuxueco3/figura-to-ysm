// 第一人称手臂：由主模型的两条手臂链生成 model.arm，并把官方手臂动画模板裁剪/映射到本模型骨骼
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export function armRig(overrides = {}) {
  return {
    shoulder: [1.15, 29.775, 0],
    bounds: { width: 3, height: 4.5, offset: [0, 1.75, 0] },
    sides: ["Left", "Right"].map((name) => ({
      name, sign: name === "Left" ? 1 : -1, root: name + "Arm", upper: name + "Arm",
    })),
    animationBoneMap: {
      LeftArm: "LeftArm", LeftForeArm: "LeftForeArm", RightArm: "RightArm", RightForeArm: "RightForeArm",
    },
    animationTemplate: fileURLToPath(new URL("./templates/arm.animation.json", import.meta.url)),
    fpArmTemplate: fileURLToPath(new URL("./templates/fp.arm.animation.json", import.meta.url)),
    ...overrides,
  };
}

const round = (v) => Math.round(v * 1e6) / 1e6;
const add = (p, d) => p.map((v, i) => round(v + d[i]));

function translateCube(cube, d) {
  const out = { ...cube, origin: add(cube.origin, d) };
  if (cube.pivot) out.pivot = add(cube.pivot, d);
  return out;
}

/**
 * 生成 models/arm.json。
 * 骨架：LeftArm → LeftForeArm → LeftHandLocator，Right 同构（YSM 只认这几个名字）。
 * 每条手臂链整体平移，让肩枢轴对齐 YSM 官方手臂模型，立方体与 UV 原样保留。
 */
export function buildArmModel(cfg, mainJson) {
  const geo = mainJson["minecraft:geometry"][0];
  const byName = new Map(geo.bones.map((b) => [b.name, b]));
  const bones = [];

  for (const side of cfg.ARM_RIG.sides) {
    const root = byName.get(side.root);
    const upper = byName.get(side.upper ?? side.root);
    const fore = byName.get(side.fore ?? side.name + "ForeArm");
    const hand = byName.get(side.hand ?? side.name + "HandLocator");
    if (!root) throw new Error("手臂模型：主模型缺少骨骼 " + side.root);
    if (!upper) throw new Error("手臂模型：主模型缺少骨骼 " + side.upper);
    if (side.fore && !fore) throw new Error("手臂模型：主模型缺少骨骼 " + side.fore);
    if (side.hand && !hand) throw new Error("手臂模型：主模型缺少骨骼 " + side.hand);
    // 单段手臂保留完整方块，用手臂最低点估计手掌位置。空前臂供模板动画绑定。
    const cubes = [...(upper.cubes || []), ...(fore?.cubes || [])];
    if (!cubes.length) throw new Error(`${side.name} 手臂没有方块，请检查 ARM_RIG.sides 的 upper / fore 映射`);
    const end = hand?.pivot ?? [root.pivot[0], Math.min(...cubes.map((c) => c.origin[1])), root.pivot[2]];
    const elbow = fore?.pivot ?? root.pivot.map((v, i) => (v + end[i]) / 2);

    const target = [side.sign * cfg.ARM_RIG.shoulder[0], cfg.ARM_RIG.shoulder[1], cfg.ARM_RIG.shoulder[2]];
    const delta = target.map((v, i) => v - root.pivot[i]);

    const armName = side.name + "Arm";
    const foreName = side.name + "ForeArm";
    const handName = side.name + "HandLocator";

    const arm = { name: armName, pivot: target };
    if (upper.rotation && upper.rotation.some((r) => r !== 0)) arm.rotation = [...upper.rotation];
    const armCubes = (upper.cubes || []).map((c) => translateCube(c, delta));
    if (armCubes.length) arm.cubes = armCubes;
    bones.push(arm);

    const foreBone = { name: foreName, parent: armName, pivot: add(elbow, delta) };
    if (fore?.rotation && fore.rotation.some((r) => r !== 0)) foreBone.rotation = [...fore.rotation];
    const foreCubes = (fore?.cubes || []).map((c) => translateCube(c, delta));
    if (foreCubes.length) foreBone.cubes = foreCubes;
    bones.push(foreBone);

    bones.push({ name: handName, parent: foreName, pivot: add(end, delta) });
  }

  const geoOut = {
    description: {
      identifier: `geometry.${cfg.id}_arm`,
      texture_width: cfg.MAIN_ATLAS.textureWidth,
      texture_height: cfg.MAIN_ATLAS.textureHeight,
      visible_bounds_width: cfg.ARM_RIG.bounds.width,
      visible_bounds_height: cfg.ARM_RIG.bounds.height,
      visible_bounds_offset: [...cfg.ARM_RIG.bounds.offset],
    },
    bones,
  };
  return { format_version: "1.12.0", "minecraft:geometry": [geoOut] };
}

/**
 * 生成 animations/arm.animation.json。
 * 模板是 YSM 默认模型的手臂姿势（持物 / 挥动 / 使用）。YSM 的 arm 动画集作用在 model.arm 上，
 * 本模型 arm.json 的骨骼名与官方一致（LeftArm / LeftForeArm / RightArm / RightForeArm），同名映射；
 * 模板里其它主模型骨骼（Head / UpperBody / *Hand …）在 arm.json 里不存在，丢弃。
 */
export function buildArmAnimations(cfg) {
  const template = JSON.parse(fs.readFileSync(cfg.ARM_RIG.animationTemplate, "utf8"));
  const map = cfg.ARM_RIG.animationBoneMap;
  const animations = {};
  let keptChannels = 0;
  let droppedChannels = 0;

  for (const [name, anim] of Object.entries(template.animations || {})) {
    const out = { ...anim };
    delete out.bones;
    const bones = {};
    for (const [bone, channels] of Object.entries(anim.bones || {})) {
      const target = map[bone];
      if (!target) {
        droppedChannels++;
        continue;
      }
      bones[target] = channels;
      keptChannels++;
    }
    if (Object.keys(bones).length) out.bones = bones;
    animations[name] = out;
  }

  return {
    json: { format_version: template.format_version || "1.8.0", animations },
    stats: {
      animations: Object.keys(animations).length,
      keptChannels,
      droppedChannels,
      bones: Object.values(map),
    },
  };
}

/** fp_arm 动画集：官方只放 parallel0..7 占位（用于第一人称手臂的并行控制器） */
export function buildFpArmAnimations(cfg) {
  return JSON.parse(fs.readFileSync(cfg.ARM_RIG.fpArmTemplate, "utf8"));
}
