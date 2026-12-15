export const creationTools = [
    { key: "productImage", name: "商品主图", sample: "watch" },
    { key: "studio", name: "商品摄影棚", sample: "teacup" },
    { key: "retouch", name: "商品精修", sample: "necklace" },
    { key: "recolor", name: "商品换色", sample: "gift_box" },
    { key: "poster", name: "营销海报", sample: "bouquet" },
    { key: "imageSet", name: "商品套图", sample: "phone" },
    { key: "referenceDesign", name: "参考图仿做", sample: "milk_tea" },
] as const;

export type CreationKey = typeof creationTools[number]["key"];
export const referenceElements = ["构图", "背景", "灯光", "色彩", "摆放", "角度", "文字布局", "原文字", "品牌标识"];
export const defaultElements = Object.fromEntries(referenceElements.slice(0, 6).map(key => [key, "是"]));
export const studioSettings = {
    风格: ["极简", "复古", "自然", "科技"],
    角度: ["正面", "侧面", "俯拍", "斜上方 45°"],
    镜头距离: ["近景", "中景", "远景"],
    光线: ["侧光", "柔光", "轮廓光", "自然光"],
    摆放: ["直立", "平放", "悬浮"],
    材质: ["实木台面", "磨砂玻璃", "石材", "绒布"],
    色彩: ["中性", "暖色", "冷色", "低饱和"],
    景深: ["浅景深", "全景清晰"],
    辅助元素: ["无", "绿植", "水滴", "几何道具"],
};
