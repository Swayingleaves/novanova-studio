export const photoTools = [
    { key: "cutout", name: "智能抠图", sample: "handbag", product: "手提包" },
    { key: "whiteBackground", name: "一键白底图", sample: "coffee_cup", product: "咖啡杯" },
    { key: "replaceBackground", name: "商品换背景", sample: "teddy", product: "毛绒玩具" },
] as const;

export type PhotoMode = (typeof photoTools)[number]["key"];
