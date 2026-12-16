// 可选的定位组各放一个标记方块。以方块中心作为握持点，导出时隐藏标记。
function prepare(model) {
  for (const name of ["LeftItemPivot", "RightItemPivot"]) {
    const hand = model.byName.get(name);
    if (!hand?.cubes.length) continue;
    const [marker] = hand.cubes;
    if (hand.cubes.length !== 1 || !marker.from || !marker.to) {
      throw new Error(`${name} 应为空组或只包含一个定位方块`);
    }
    hand.pivot = marker.from.map((v, i) => (v + marker.to[i]) / 2);
    hand.cubes = [];
  }
}

// 此时使用改名后的骨骼名。时间以秒为单位，旋转以度为单位。
function animate(animations) {
  animations.greet = {
    loop: false,
    animation_length: 1.2,
    bones: {
      RightArm: {
        rotation: {
          0: [0, 0, 0],
          0.3: [-120, 0, 15],
          0.6: [-120, 0, -10],
          0.9: [-120, 0, 15],
          1.2: [0, 0, 0],
        },
      },
    },
  };
}

export default {
  id: "custom_avatar",
  SOURCE: { model: "./model.bbmodel" },
  OUT: "./dist/custom_avatar",
  metadata: { name: "Custom Avatar" },
  BONE_RENAME: {
    root: "Root",
    arm_l: "LeftArm",
    arm_r: "RightArm",
    LeftItemPivot: "LeftHandLocator",
    RightItemPivot: "RightHandLocator",
  },
  STATE_MAP: [
    { src: "idling", name: "idle", loop: true },
    { src: "walking", name: "walk", loop: true },
  ],
  EXTRA: ["greet"],
  properties: { extra_animation: { greet: "打招呼" } },
  plugins: [{ prepare, animate }],
};
