// ysm.json + functions + lang + 说明文件
import fs from "node:fs";
import path from "node:path";

export function playerFiles() {
  return {
    model: {
      main: "models/main.json",
      // 2.6.5 必填：第一人称手臂 rig（缺这个整包解析失败，报 missing_file player-arm-model）
      arm: "models/arm.json",
    },
    animation: {
      main: "animations/main.animation.json",
      arm: "animations/arm.animation.json",
      extra: "animations/extra.animation.json",
      fp_arm: "animations/fp.arm.animation.json",
    },
    texture: [{ uv: "textures/default.png" }],
  };
}

function defaultManifest(cfg, player) {
  const metadata = { name: cfg.id, ...cfg.metadata };
  metadata.authors = [...(metadata.authors || []), { name: "tartaric_acid", role: "YSM-Utils arm animation template (MIT)" }];
  return {
    spec: 2,
    metadata,
    properties: {
      height_scale: cfg.SCALE.height, width_scale: cfg.SCALE.width,
      default_texture: "default", preview_animation: "idle", all_cutout: true,
      extra_animation: Object.fromEntries(cfg.EXTRA.map((name) => [name, name])),
      ...cfg.properties,
    },
    files: { player },
  };
}

export function writePack(cfg) {
  const manifest = (cfg.manifest ?? defaultManifest)(cfg, playerFiles());
  fs.writeFileSync(path.join(cfg.OUT, "ysm.json"), JSON.stringify(manifest, null, 2));
  if (cfg.licenseFile) fs.copyFileSync(cfg.licenseFile, path.join(cfg.OUT, "LICENSE"));
  const dir = path.join(cfg.OUT, "licenses/YSM-Utils-Plugins");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(new URL("./templates/LICENSE-YSM-Utils-Plugins", import.meta.url), path.join(dir, "LICENSE"));
  for (const plugin of cfg.plugins) plugin.write?.(cfg);
}
