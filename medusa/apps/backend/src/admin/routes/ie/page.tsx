/**
 * IE 生产工程看板（Admin 单页多 Tab，mapping §6 缺口第 2/4/5/6 项的 Admin 挂账项落地）：
 * ① 产线（拓扑/节拍/线平衡） ② OEE 三因子 ③ 人效 ④ 成本差异 ⑤ 防错 ⑥ TPM 点检/停机。
 * 数据链路：浏览器 → /admin/ie/*（Medusa 会话代理）→ OfbizClient JWT → OFBiz /carpai/ie/v1/*。
 * OFBiz 为唯一权威数据源，本页面仅展示 + 轻量登记（建线/差异登记走 REST 透传）。
 */

import { useState } from "react"
import { ChartBar } from "@medusajs/icons"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Container, Heading, Text } from "@medusajs/ui"
import { CostVarianceSection } from "../../components/ie/cost-variance-section"
import { ErgoSection } from "../../components/ie/ergo-section"
import { LaborEfficiencySection } from "../../components/ie/labor-efficiency-section"
import { LinesSection } from "../../components/ie/lines-section"
import { OeeSection } from "../../components/ie/oee-section"
import { PokaYokesSection } from "../../components/ie/poka-yokes-section"
import { TpmSection } from "../../components/ie/tpm-section"

type IeTab = "lines" | "oee" | "labor" | "cost" | "poka" | "tpm" | "ergo"

const TABS: Array<{ key: IeTab; label: string }> = [
  { key: "lines", label: "产线 / 线平衡" },
  { key: "oee", label: "OEE 三因子" },
  { key: "labor", label: "人效" },
  { key: "cost", label: "标准成本差异" },
  { key: "poka", label: "防错检查点" },
  { key: "tpm", label: "TPM 点检 / 停机" },
  { key: "ergo", label: "人机工效" },
]

const IeConsolePage = () => {
  const [activeTab, setActiveTab] = useState<IeTab>("lines")
  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y divide-ui-border-base p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <Heading level="h1">IE 生产工程看板</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            产线拓扑/节拍 · OEE 三因子 · 人效 · 标准成本差异 · 防错 · TPM 点检 · 人机工效；数据源 OFBiz /carpai/ie/v1（IE-COST-1/2/4）
          </Text>
        </div>
        <div className="flex gap-x-1 overflow-x-auto px-4 pt-2">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              className={`whitespace-nowrap rounded-t-md px-3 py-2 text-sm transition-colors ${
                activeTab === tab.key
                  ? "border-b-2 border-ui-fg-primary font-medium text-ui-fg-primary"
                  : "text-ui-fg-subtle hover:bg-ui-bg-subtle hover:text-ui-fg-base"
              }`}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {activeTab === "lines" && <LinesSection />}
        {activeTab === "oee" && <OeeSection />}
        {activeTab === "labor" && <LaborEfficiencySection />}
        {activeTab === "cost" && <CostVarianceSection />}
        {activeTab === "poka" && <PokaYokesSection />}
        {activeTab === "tpm" && <TpmSection />}
        {activeTab === "ergo" && <ErgoSection />}
      </Container>
    </div>
  )
}

export const config = defineRouteConfig({
  label: "IE 生产工程",
  icon: ChartBar,
})

export default IeConsolePage
