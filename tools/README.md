# Figura 模型转 Yes Steve Model 2.6.5

从 Blockbench `.bbmodel` 读取方块、骨骼、PNG 和关键帧，生成 YSM 玩家模型包。使用 Node.js 22 或 24，无需安装 npm 依赖。以下命令都在 `tools/` 的上级目录执行。

## 检查和构建

无参数运行或使用 `--help` 可查看用法。假设模型位于 `../avatar/model.bbmodel`，先用 `--inspect` 查看骨骼、隐藏组、动画名、非方块元素和自动图集布局。

```sh
node tools/build-all.mjs --inspect ../avatar/model.bbmodel
```

将[基础配置](../examples/basic/config.json)复制到 `../avatar/config.json`，按检查结果替换骨骼名与动画名。如果手臂已经叫 `LeftArm`、`RightArm`，动画也已经使用 YSM 状态名，可以直接用以下最小配置。

```json
{
  "id": "my_avatar",
  "SOURCE": { "model": "./model.bbmodel" },
  "OUT": "./dist/my_avatar",
  "metadata": { "name": "My Avatar" }
}
```

```sh
node tools/build-all.mjs --config ../avatar/config.json
```

配置内的相对路径以配置文件所在目录为准。命令行的 `--out` 以当前目录为准，并覆盖 `OUT`。上例会生成 `../avatar/dist/my_avatar/ysm.json` 和对应资源。每次构建都先在临时目录生成和校验，再复制到输出目录。复制会覆盖同名文件，保留其他文件，建议每个模型各用一个输出目录。

将包含 `ysm.json` 的文件夹复制到游戏实例的 `config/yes_steve_model/custom/`，在游戏中执行 `/ysm model reload`，确认成功后选择模型。目标环境为 Minecraft 1.20.1 Forge 和 YSM 2.6.5。

## 常用配置

| 字段 | 用途 |
| --- | --- |
| `id` | 用于几何标识符。支持英文字母、数字、下划线和短横线。 |
| `metadata`、`licenseFile` | 设置名称、作者、许可等 YSM 元数据。`licenseFile` 指向要复制到包根 `LICENSE` 的文件。工具另附手臂模板的 MIT 许可。 |
| `BONE_RENAME` | 源骨骼名到输出名的映射，同时应用到动画。比如 `{"arm_l":"LeftArm","LeftItemPivot":"LeftHandLocator"}`。 |
| `BONE_DELETE`、`INCLUDE_HIDDEN` | 指定要移除的骨骼和要保留的隐藏组，均使用源名称。删除父级时也要处理子骨骼。 |
| `BONE_ADD` | 添加定位骨骼，形如 `[{"name":"BackpackLocator","parent":"Body","pivot":[0,20,3]}]`。`pivot` 使用导出后的 Bedrock 坐标。 |
| `STATE_MAP` | 省略时沿用源动画名。指定后仅转换列出的源动画，形如 `[{"src":"walking","name":"walk","loop":true}]`。`drop` 可排除指定源骨骼的轨道。缺少 `idle` 时生成静态待机。 |
| `STATE_MAP[].lengthScale` | 正数，同时缩放动画时长和骨骼关键帧时间。例如 `1.6` 让动作放慢，配置中另加的 `soundEffects` 使用目标时间。 |
| `STATE_MAP[].valueScale` | 按通道缩放关键帧数值，例如 `{"rotation":0.7,"position":0.7}`。省略的通道保持原值。 |
| `EXTRA` | 轮盘动画的输出名列表。动画会单独写入 `extra.animation.json`。可用 `properties.extra_animation` 自定义显示名。 |
| `SCALE`、`BOUNDS` | `SCALE` 的 `height` 和 `width` 默认为 1。`BOUNDS` 可设置可见范围的 `width`、`height` 和 `offset`。 |
| `MAIN_ATLAS` | 省略时自动排列贴图，并预留透明像素。自定义时可复制 `--inspect` 输出的 `atlas`，再调整各槽位。默认透明像素在右下角，可用 `TRANSPARENT_UV.main` 指定 `{ "u": 0, "v": 0 }` 等空白位置。 |
| `MESH_REPLACEMENTS` | 按 mesh UUID 或名称指定简化方块，字段为源坐标 `from`、`to`，贴图序号 `texture` 和四个 UV 坐标 `uv`。六面共用同一块贴图。 |

### 第一人称手臂

默认从 `LeftArm` 和 `RightArm` 提取方块，识别同侧的 `ForeArm` 和 `HandLocator`。单段手臂保留整段方块，空前臂用于绑定模板动画，没有手部定位点时用方块下缘估计。分段手臂可以在配置中添加以下 `ARM_RIG`，名称使用改名后的骨骼名。`root` 提供肩部枢轴，`upper` 和 `fore` 提供方块。

```json
{
  "ARM_RIG": {
    "sides": [
      { "name": "Left", "sign": 1, "root": "LeftArm", "upper": "upper_l", "fore": "lower_l", "hand": "LeftHandLocator" },
      { "name": "Right", "sign": -1, "root": "RightArm", "upper": "upper_r", "fore": "lower_r", "hand": "RightHandLocator" }
    ]
  }
}
```

## 转换范围与扩展

支持独立命名的骨骼、逐面 UV、内嵌或外部 PNG、位置/旋转/缩放通道的单数据点线性和 Catmull-Rom 关键帧。旋转 UV、其他插值和未配置替换的 mesh 会报错。源动画名称与 YSM 状态名不同时需要映射。工具不会执行 Figura Lua，脚本驱动的表情、物理、动作切换和额外模型需要单独适配。

需要扩展时，将配置写为导出默认对象的 `.mjs` 文件。`plugins` 数组按顺序调用各阶段的同步函数，可只实现需要的部分。

| 函数 | 作用 |
| --- | --- |
| `prepare(model, cfg)` | 在生成图集和几何前调整源骨骼或方块。 |
| `animate(animations, model, cfg)` | 在关键帧转换后补充或覆盖动作。 |
| `write(cfg)` | 向临时目录 `cfg.OUT` 写入附加资源、语言、Molang 或说明文件。 |
| `verify(cfg)` | 返回模型专属的错误消息数组，空数组表示通过。 |

配置还可提供 `manifest(cfg, player)` 返回完整的 `ysm.json` 对象，`player` 包含通用流程生成的玩家资源引用。

[进阶配置](../examples/advanced/config.mjs)会把 `LeftItemPivot` 和 `RightItemPivot` 组中的单个标记方块替换为位于方块中心的握持点。没有标记时可省略这两个组。插件还会为 `RightArm` 添加 `greet` 轮盘动作。将该配置复制到 `../avatar/config.mjs`，按模型调整 `arm_l`、`arm_r`、`idling` 和 `walking` 等源名称后运行构建。

```sh
node tools/build-all.mjs --config ../avatar/config.mjs
```

运行 `node --test tools/build.test.mjs` 可在临时目录中测试两份示例配置，包括贴图合并、定位点、动画分组、模板许可和构建失败时的输出保护。

## Molang 接口核对

[构建校验器](verify.mjs)会检查动画、函数文件和设置表单 `value` 中的 `ysm.*` 与 `ctrl.*` 名称。遇到[校验表](molang-2.6.5.json)未收录的名称时，构建会报错。函数文件还会检查无参数的 `ctrl.ride`。判断玩家是否正在骑乘请用 `q.is_riding`，匹配特定载具可用 `ctrl.ride('vehicle', '$minecraft:pig')`。其他参数、调用时机和实际效果仍需在游戏中确认。

校验表中的 146 个名称已按 OpenYSM 2.6.5 源码（提交 `4917ec4`）逐项核对。[YSMBinding.java][ysm] 注册了其中 110 个 `ysm.*` 名称，[CtrlBinding.java][ctrl] 注册了其余 36 个 `ctrl.*` 名称。`ysm.sync` 和 `ysm.defer` 的名称常量见 [MolangEventDispatcher.java][constants]。

[ysm]: https://github.com/OpenYSM/OpenYSM/blob/4917ec4babde43ae9d506f0c095c3f8007aad2e2/src/main/java/com/elfmcys/yesstevemodel/client/animation/molang/YSMBinding.java#L65-L194
[ctrl]: https://github.com/OpenYSM/OpenYSM/blob/4917ec4babde43ae9d506f0c095c3f8007aad2e2/src/main/java/com/elfmcys/yesstevemodel/client/animation/molang/CtrlBinding.java#L43-L89
[constants]: https://github.com/OpenYSM/OpenYSM/blob/4917ec4babde43ae9d506f0c095c3f8007aad2e2/src/main/java/com/elfmcys/yesstevemodel/client/animation/molang/MolangEventDispatcher.java#L17-L19
