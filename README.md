# figura-to-ysm

将 Figura 角色的 Blockbench 模型、PNG 贴图和关键帧转换为 Yes Steve Model 2.6.5 玩家模型包。使用 Node.js 22 或 24，无需安装 npm 依赖。

## AI 辅助说明

本项目使用 AI 辅助编写转换代码、示例配置、测试和文档。转换在本地运行，无需调用 AI 服务。

## 转换自己的模型

把 `model.bbmodel` 和外部贴图放在与本仓库同级的 `avatar/` 目录中，保留模型引用的贴图相对路径。在仓库根目录运行以下命令，查看骨骼、动画名和图集布局。

```sh
node tools/build-all.mjs --inspect ../avatar/model.bbmodel
```

复制[基础配置](examples/basic/config.json)到 `../avatar/config.json`，按检查结果修改 `BONE_RENAME` 和 `STATE_MAP`。示例把 `wave` 放入轮盘。如果模型没有该动作，请同时移除 `STATE_MAP`、`EXTRA` 和 `properties.extra_animation` 中的 `wave`。

```sh
node tools/build-all.mjs --config ../avatar/config.json
```

构建通过后，将 `../avatar/dist/my_avatar/` 整个文件夹复制到游戏实例的 `config/yes_steve_model/custom/`。在游戏中执行 `/ysm model reload`，确认重载成功后选择模型。

## 扩展与测试

[进阶配置](examples/advanced/config.mjs)演示如何提取手部定位点和添加轮盘动作。配置字段、插件接口与转换限制见[工具说明](tools/README.md)。

运行 `node --test tools/build.test.mjs` 即可测试两个示例。测试会在临时目录内生成模型与贴图。

## 资源来源与许可

本仓库采用 [MIT 许可](LICENSE)（Copyright (c) 2026 yuxueco3）。转载、修改或再发布时，请保留版权声明与许可文本。

第一人称手臂动画模板来自 tartaric_acid 的 [YSM-Utils-Plugins](https://github.com/YesSteveModel/YSM-Utils-Plugins)，按 [MIT 许可](tools/templates/LICENSE-YSM-Utils-Plugins)使用，版权归原作者所有。构建时会把许可文本复制到模型包的 `licenses/YSM-Utils-Plugins/LICENSE`。

发布转换后的模型时，请按源模型、贴图和动画各自的许可保留署名和许可文本，并注明所做的修改。可用 `metadata` 填写作者和许可，用 `licenseFile` 将许可文件复制到模型包根目录。
