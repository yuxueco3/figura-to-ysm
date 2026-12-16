import { textureDataURL } from "./lib/bbmodel.mjs";
import { decodePNG, encodePNG, blit } from "./lib/png.mjs";

const powerOfTwo = (n) => 2 ** Math.ceil(Math.log2(n));

// 按高度排成若干行。贴图保持原始像素，几何导出时按各自 UV 分辨率换算。
export function autoAtlas(model) {
  const slots = model.textures.map((tex, index) => {
    const { width: w, height: h } = decodePNG(textureDataURL(tex, model.source));
    return {
      tex: index, name: tex.name, w, h,
      uvW: tex.uv_width || model.raw.resolution?.width || w,
      uvH: tex.uv_height || model.raw.resolution?.height || h,
    };
  });
  if (!slots.length) throw new Error("源模型没有贴图");
  const area = slots.reduce((sum, s) => sum + s.w * s.h, 0);
  const width = powerOfTwo(Math.max(Math.sqrt(area), ...slots.map((s) => s.w)));
  let x = 0, y = 0, row = 0;
  for (const slot of slots.sort((a, b) => b.h - a.h)) {
    if (x + slot.w > width) {
      y += row;
      x = row = 0;
    }
    Object.assign(slot, { x, y });
    x += slot.w;
    row = Math.max(row, slot.h);
  }
  // 右下角留一格供隐藏面使用，避免覆盖原图。
  const height = powerOfTwo(y + row + Number(x === width));
  return { width, height, textureWidth: width, textureHeight: height, slots };
}

export function compose(model, atlas, transparent) {
  const { width, height, slots } = atlas;
  const positive = (n) => Number.isInteger(n) && n > 0;
  if (!positive(width) || !positive(height) || width !== atlas.textureWidth || height !== atlas.textureHeight) {
    throw new Error("图集尺寸无效，textureWidth/textureHeight 应与输出像素尺寸一致");
  }
  const dst = { width, height, data: new Uint8Array(width * height * 4) };
  const used = [];
  for (const slot of slots) {
    const { tex, x, y, w, h, uvW, uvH } = slot;
    if (!model.textures[tex]) throw new Error("缺少贴图槽 " + tex);
    if (![x, y].every(Number.isInteger) || x < 0 || y < 0 || x + w > width || y + h > height ||
        ![uvW, uvH].every(positive)) throw new Error(`贴图槽 ${tex} 越界或 UV 分辨率无效`);
    if (used.some((s) => s.tex === tex || (x < s.x + s.w && s.x < x + w && y < s.y + s.h && s.y < y + h))) {
      throw new Error(`贴图槽 ${tex} 重复或重叠`);
    }
    const img = decodePNG(textureDataURL(model.textures[tex], model.source));
    if (img.width !== w || img.height !== h) throw new Error(`贴图 ${tex} 实际 ${img.width}x${img.height}，图集计划 ${w}x${h}`);
    blit(dst, img, x, y);
    used.push(slot);
  }
  if (transparent) {
    const { u, v } = transparent;
    if (![u, v].every(Number.isInteger) || u < 0 || u >= width || v < 0 || v >= height || dst.data[(v * width + u) * 4 + 3] !== 0) {
      throw new Error(`图集透明像素 (${u}, ${v}) 越界或被占用`);
    }
  }
  return { png: encodePNG(dst) };
}
