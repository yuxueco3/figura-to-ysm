import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build, loadConfig } from "./build-all.mjs";
import { checkMolangText } from "./verify.mjs";
import { buildMainAnimations } from "./build-anims.mjs";
import { encodePNG, decodePNG } from "./lib/png.mjs";
import { render, sceneFromBedrock } from "./lib/render.mjs";

test("预览按实际分辨率取面内像素，透明边缘保留背景色", () => {
  const data = new Uint8Array(8 * 8 * 4);
  data.set([200, 100, 50, 255], (3 * 8 + 4) * 4);
  const scene = sceneFromBedrock({ "minecraft:geometry": [{
    description: { texture_width: 4, texture_height: 4 },
    bones: [{ name: "panel", pivot: [0, 0, 0], cubes: [{
      origin: [-2, -2, 0], size: [4, 4, 1], uv: { north: { uv: [4, 0], uv_size: [-4, 4] } },
    }] }],
  }] }, [{ width: 8, height: 8, data }]);
  const img = render(scene, { width: 8, height: 8, scale: 2, cy: 4 });
  const pixel = (x, y) => [...img.data.slice((y * 8 + x) * 4, (y * 8 + x + 1) * 4)];
  assert.deepEqual(pixel(3, 3), [160, 80, 40, 255]);
  assert.deepEqual(pixel(4, 3), [28, 30, 36, 255]);
});

test("派生动作同步缩放时长和关键帧时间，原动作时间轴保持独立", () => {
  const model = { bones: [{ uuid: "b", name: "Body" }], animations: [{
    name: "move", length: 1, loop: "loop", animators: { b: { keyframes: [0, 1 / 3, 1].map(time => ({
      time, channel: "rotation", interpolation: "catmullrom", data_points: [{ x: 20, y: 0, z: 0 }],
    })) } },
  }] };
  const cfg = { plugins: [], BONE_DELETE: [], STATE_MAP: [
    { src: "move", name: "walk", lengthScale: 1.6, valueScale: { rotation: 0.7 } },
    { src: "move", name: "run" },
    { src: "move", name: "still", valueScale: { rotation: 0 } },
  ] };
  const { walk, run, still } = buildMainAnimations(cfg, model).json.animations;
  assert.equal(walk.animation_length, 1.6);
  assert.deepEqual(Object.keys(walk.bones.Body.rotation), ["0.0000", "0.5333", "1.6000"]);
  assert.deepEqual(walk.bones.Body.rotation["0.5333"], { post: [14, 0, 0], lerp_mode: "catmullrom" });
  assert.deepEqual(run.bones.Body.rotation["1.0000"].post, [20, 0, 0]);
  assert.deepEqual(still.bones.Body.rotation["1.0000"].post, [0, 0, 0]);
  cfg.STATE_MAP[0].lengthScale = 0;
  assert.throws(() => buildMainAnimations(cfg, model), /lengthScale/);
});

test("函数文件区分骑乘状态查询和带参数的骑乘条件", () => {
  const check = (text) => checkMolangText("test@player_update.molang", text);
  for (const expr of ["ctrl.ride", "ctrl.ride( )"]) {
    assert.match(check(`v.busy = ctrl.walk || ${expr};`).join("\n"), /q\.is_riding/);
  }
  assert.deepEqual(check("/* ctrl.ride */ v.a = q.is_riding; v.b = ctrl.ride('vehicle', '$minecraft:pig');"), []);
});

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ysm-build-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function exampleModel(dir) {
  const png = (size, color) => encodePNG({ width: size, height: size, data: Uint8Array.from(Array(size * size).fill(color).flat()) });
  const red = [255, 0, 0, 255], blue = [0, 0, 255, 255];
  fs.writeFileSync(path.join(dir, "blue.png"), png(4, blue));
  const cube = (uuid, x, texture) => ({
    type: "cube", uuid, name: uuid, from: [x, 4, -1], to: [x + 2, 12, 1],
    faces: { north: { texture, uv: [0, 0, 2, 2] } },
  });
  return {
    resolution: { width: 2, height: 2 },
    textures: [{ name: "red.png", source: "data:image/png;base64," + png(2, red).toString("base64") }, { name: "blue.png", relative_path: "blue.png" }],
    elements: [cube("left", -4, 0), cube("right", 2, 1)],
    groups: [{ uuid: "base", name: "root" }, { uuid: "l", name: "arm_l", origin: [-3, 12, 0] }, { uuid: "r", name: "arm_r", origin: [3, 12, 0] }],
    outliner: [{ uuid: "base", children: [{ uuid: "l", children: ["left"] }, { uuid: "r", children: ["right"] }] }],
    animations: ["idling", "walking", "wave"].map((name) => ({ name, length: 1, animators: {
      l: { keyframes: [{ channel: "rotation", time: 0, data_points: [{ x: 10, y: 0, z: 0 }] }] },
    } })),
  };
}

test("基础配置转换独立骨架、混合 PNG、动画和轮盘，失败时保留上次结果", async (t) => {
  const dir = temporary(t);
  const file = path.join(dir, "config.json");
  fs.copyFileSync(new URL("../examples/basic/config.json", import.meta.url), file);
  fs.writeFileSync(path.join(dir, "model.bbmodel"), JSON.stringify(exampleModel(dir)));
  const cfg = await loadConfig(file);
  assert.equal(cfg.OUT, path.join(dir, "dist/my_avatar"));
  build(cfg);
  const read = (f) => fs.readFileSync(path.join(cfg.OUT, f));
  const json = (f) => JSON.parse(read(f));
  const manifest = json("ysm.json");
  assert.deepEqual(Object.keys(manifest.files), ["player"]);
  assert.deepEqual(manifest.properties.extra_animation, { wave: "挥手" });
  assert.equal(manifest.metadata.license, undefined);
  const { model: models, animation } = manifest.files.player;
  const arm = json(models.arm)["minecraft:geometry"][0];
  assert.equal(arm.bones.filter((b) => b.cubes?.length).length, 2);
  const geo = json(models.main)["minecraft:geometry"][0];
  const image = decodePNG(read("textures/default.png"));
  for (const [name, color, size] of [["LeftArm", [255, 0, 0, 255], 2], ["RightArm", [0, 0, 255, 255], 4]]) {
    const bone = geo.bones.find((b) => b.name === name);
    assert.equal(bone.parent, "Root");
    const { north, south } = bone.cubes[0].uv;
    assert.deepEqual(north.uv_size, [size, size]);
    for (const [face, expected] of [[north, color], [south, [0, 0, 0, 0]]]) {
      const offset = (face.uv[1] * image.width + face.uv[0]) * 4;
      assert.deepEqual([...image.data.slice(offset, offset + 4)], expected);
    }
  }
  assert.deepEqual(Object.keys(json(animation.main).animations), ["idle", "walk"]);
  const wave = json(animation.extra).animations.wave;
  assert.equal(wave.loop, false);
  assert.deepEqual(wave.bones.LeftArm.rotation["0.0000"], [10, 0, 0]);
  assert.throws(() => build({ ...cfg, id: "bad", properties: { extra_animation: { missing: "Missing" } } }), /missing/);
  assert.deepEqual(json("ysm.json"), manifest);
  assert.equal(json(models.main)["minecraft:geometry"][0].description.identifier, "geometry.my_avatar");
});

test("进阶配置从标记提取握持点，生成独立轮盘动作并附带模板许可", async (t) => {
  const dir = temporary(t);
  const file = path.join(dir, "config.mjs");
  fs.copyFileSync(new URL("../examples/advanced/config.mjs", import.meta.url), file);
  const model = exampleModel(dir);
  model.animations = model.animations.filter((a) => a.name !== "wave");
  model.elements.push({ type: "cube", uuid: "marker", from: [-4, 3, -2], to: [-2, 5, 0] });
  model.outliner[0].children[0].children.push({ uuid: "grip", name: "LeftItemPivot", children: ["marker"] });
  fs.writeFileSync(path.join(dir, "model.bbmodel"), JSON.stringify(model));
  const cfg = await loadConfig(file);
  build(cfg);
  const read = (name) => fs.readFileSync(path.join(cfg.OUT, name));
  const manifest = JSON.parse(read("ysm.json"));
  const { model: models, animation } = manifest.files.player;
  const bones = JSON.parse(read(models.main))["minecraft:geometry"][0].bones;
  const grip = bones.find((b) => b.name === "LeftHandLocator");
  assert.deepEqual(grip.pivot, [3, 4, -1]);
  assert.equal(grip.cubes, undefined);
  assert.equal(JSON.parse(read(animation.main)).animations.greet, undefined);
  const { greet } = JSON.parse(read(animation.extra)).animations;
  assert.equal(manifest.properties.extra_animation.greet, "打招呼");
  assert.deepEqual(greet.bones.RightArm.rotation["1.2000"], [0, 0, 0]);
  assert.deepEqual(read("licenses/YSM-Utils-Plugins/LICENSE"),
    fs.readFileSync(new URL("./templates/LICENSE-YSM-Utils-Plugins", import.meta.url)));
});
