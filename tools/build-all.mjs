import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadBBModel } from "./lib/bbmodel.mjs";
import { convertGeometry } from "./build-model.mjs";
import { armRig, buildArmModel, buildArmAnimations, buildFpArmAnimations } from "./build-arm.mjs";
import { autoAtlas, compose } from "./build-atlas.mjs";
import { writeAnimations } from "./build-anims.mjs";
import { writePack } from "./build-pack.mjs";
import { verify } from "./verify.mjs";

export async function loadConfig(file, out) {
  if (file === undefined) throw new Error("请通过 --config 指定模型配置文件；示例见 examples/basic/config.json");
  const configPath = path.resolve(file);
  const profile = configPath.endsWith(".json") ? JSON.parse(fs.readFileSync(configPath, "utf8"))
    : (await import(pathToFileURL(configPath).href)).default;
  if (!profile?.SOURCE?.model || !(out || profile.OUT) || !/^[a-z0-9_-]+$/i.test(profile.id ?? "")) {
    throw new Error("配置需要 id（字母、数字、下划线或短横线）、SOURCE.model 和 OUT");
  }
  const resolve = (p) => path.resolve(path.dirname(configPath), p);
  const rig = armRig(profile.ARM_RIG);
  for (const key of ["animationTemplate", "fpArmTemplate"]) rig[key] = resolve(rig[key]);
  const cfg = {
    plugins: [], EXTRA: [], BONE_DELETE: [], BONE_RENAME: {}, ...profile,
    ARM_RIG: rig,
    SOURCE: Object.fromEntries(Object.entries(profile.SOURCE).map(([k, p]) => [k, resolve(p)])),
    SCALE: { height: 1, width: 1, ...profile.SCALE },
    licenseFile: profile.licenseFile && resolve(profile.licenseFile),
    OUT: out ? path.resolve(out) : resolve(profile.OUT),
  };
  if (Object.values(cfg.SOURCE).some((p) => path.dirname(p) === cfg.OUT)) throw new Error("输出目录请与源模型目录分开");
  return cfg;
}

function generate(cfg) {
  const model = loadBBModel(cfg.SOURCE.model, { includeHidden: cfg.INCLUDE_HIDDEN });
  for (const plugin of cfg.plugins) plugin.prepare?.(model, cfg);
  cfg.MAIN_ATLAS ??= autoAtlas(model);
  const atlas = cfg.MAIN_ATLAS;
  const transparent = cfg.TRANSPARENT_UV?.main ?? { u: atlas.width - 1, v: atlas.height - 1 };
  const { png } = compose(model, atlas, transparent);
  const main = convertGeometry(model, {
    atlas, transparent, rename: cfg.BONE_RENAME, drop: cfg.BONE_DELETE, add: cfg.BONE_ADD,
    identifier: `geometry.${cfg.id}`, bounds: cfg.BOUNDS, meshReplacements: cfg.MESH_REPLACEMENTS,
  });
  const arm = buildArmModel(cfg, main);
  for (const dir of ["models", "textures", "animations"]) fs.mkdirSync(path.join(cfg.OUT, dir), { recursive: true });
  const save = (file, value) => fs.writeFileSync(path.join(cfg.OUT, file), JSON.stringify(value));
  save("models/main.json", main);
  save("models/arm.json", arm);
  save("animations/arm.animation.json", buildArmAnimations(cfg).json);
  save("animations/fp.arm.animation.json", buildFpArmAnimations(cfg));
  fs.writeFileSync(path.join(cfg.OUT, "textures/default.png"), png);
  const anims = writeAnimations(cfg, model);
  writePack(cfg);
  const problems = verify(cfg);
  for (const plugin of cfg.plugins) problems.push(...(plugin.verify?.(cfg) ?? []));
  if (problems.length) throw new Error(`校验失败（${problems.length} 项）\n${problems.join("\n")}`);
  return { ...verify.stats, ...anims.stats, atlas: [atlas.width, atlas.height] };
}

// 在独立目录校验，避免旧包残留文件掩盖缺失资源，也避免转换失败覆盖当前成品。
export function build(cfg) {
  const parent = path.dirname(cfg.OUT);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, ".ysm-build-"));
  try {
    const stats = generate({ ...cfg, OUT: stage });
    fs.cpSync(stage, cfg.OUT, { recursive: true });
    return stats;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    config: { type: "string", short: "c" }, out: { type: "string", short: "o" },
    inspect: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help || (values.config === undefined && values.inspect === undefined)) {
    console.log(`node tools/build-all.mjs --config <config.json|config.mjs> [--out <目录>]
node tools/build-all.mjs --inspect <model.bbmodel>
配置示例见 examples/basic/config.json 和 examples/advanced/config.mjs。`);
    return;
  }
  if (values.inspect !== undefined) {
    const model = loadBBModel(path.resolve(values.inspect));
    console.log(JSON.stringify({
      bones: model.bones.map(({ name, parent, cubes }) => ({ name, parent, cubes: cubes.length })),
      hidden: model.hidden, animations: model.animations.map((a) => a.name),
      nonCubes: [...model.elements.values()].filter((e) => e.type && e.type !== "cube").map(({ name, type, uuid }) => ({ name, type, uuid })),
      atlas: autoAtlas(model),
    }, null, 2));
    return;
  }
  const cfg = await loadConfig(values.config, values.out);
  const stats = build(cfg);
  console.log(`${cfg.id} 校验通过，${stats.bones} 个骨骼，${stats.cubes} 个方块，${stats.animations} 个角色动画，图集 ${stats.atlas.join("×")}\n${cfg.OUT}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
