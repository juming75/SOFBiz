export type Industry = {
  slug: string
  index: string
  name: string
  summary: string
  capabilities: string[]
}

export const INDUSTRIES: Industry[] = [
  {
    slug: "carton",
    index: "01",
    name: "纸箱包装",
    summary: "箱型即产品族，尺寸、楞型、材质、印刷按面积计价，版费与刀模独立核算。",
    capabilities: ["尺寸即时报价", "楞型与材质组合", "印刷版费/刀模"],
  },
  {
    slug: "cable",
    index: "02",
    name: "线缆制造",
    summary: "型号对应芯数、截面、长度与电压等级，铜价联动，盘号与批次全程可追溯。",
    capabilities: ["铜价联动", "定尺切割", "盘号/批次追溯"],
  },
  {
    slug: "sensor",
    index: "03",
    name: "称重传感器",
    summary: "按量程、精度、输出组织产品族，多层 BOM，序列号标定与保修记录齐全。",
    capabilities: ["参数选型", "序列号追溯", "标定与质检报告"],
  },
  {
    slug: "steel",
    index: "04",
    name: "钢材批发",
    summary: "材质、规格、产地、标准四维矩阵，理计与实重并行，支持锁价与加工成材率。",
    capabilities: ["规格矩阵", "多仓库存", "锁价与磅差"],
  },
]
