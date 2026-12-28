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
    slug: "connected-vehicle",
    index: "03",
    name: "车联网设备",
    summary:
      "覆盖车载称重传感器、GPS/BD 定位终端与 GPS/BD 视频终端，按量程、精度、定位与视频通道组织产品族，序列号绑定车辆，标定、质检与平台接入协议齐全。",
    capabilities: ["车载称重/GPS·BD定位/视频终端", "序列号与车辆绑定", "标定质检与平台接入"],
  },
  {
    slug: "steel",
    index: "04",
    name: "钢材批发",
    summary: "材质、规格、产地、标准四维矩阵，理计与实重并行，支持锁价与加工成材率。",
    capabilities: ["规格矩阵", "多仓库存", "锁价与磅差"],
  },
  {
    slug: "textile",
    index: "05",
    name: "纺织产业",
    summary:
      "覆盖布匹、成衣、鞋袜、地毯、窗帘等品类，按成分、克重、幅宽、花型色号组织产品族，管理缸差批次、裁剪用料与成衣尺码矩阵。",
    capabilities: ["面料成分与色号批次", "成衣/家纺多品类", "缸差与用料核算"],
  },
  {
    slug: "drone",
    index: "06",
    name: "无人机成品和配件",
    summary:
      "覆盖整机与飞控、电池、桨叶、载荷等配件，维护整机多层 BOM、适配机型、序列号与固件版本，支持标定、维修与保修记录追溯。",
    capabilities: ["整机+配件 BOM", "序列号/固件追溯", "适配机型与维保"],
  },
  {
    slug: "ugv",
    index: "07",
    name: "无人车成品和配件",
    summary:
      "覆盖无人车整车、线控底盘与传感器、电池等配件，按车型配置组织选型，记录出厂标定、车端序列号与售后维修闭环。",
    capabilities: ["整车/底盘/配件", "车型配置与标定", "售后维修闭环"],
  },
  {
    slug: "telecom-electronics",
    index: "08",
    name: "通讯电子",
    summary:
      "覆盖通讯模组、定位/通信终端与电子元器件，按频段、协议、封装与认证组织规格，管理批次追溯、替代料与齐套发货。",
    capabilities: ["频段协议与认证管理", "元器件批次追溯", "替代料与齐套"],
  },
]
