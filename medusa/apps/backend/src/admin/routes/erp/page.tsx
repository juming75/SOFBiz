import { useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { CloudArrowUp } from "@medusajs/icons"
import { Container, Heading, Text } from "@medusajs/ui"
import OrderSyncSection from "../../components/erp/order-sync-section"
import AfterSalesSection from "../../components/erp/after-sales-section"
import SettlementSection from "../../components/erp/settlement-section"
import ReconciliationSection from "../../components/erp/reconciliation-section"
import AuditSection from "../../components/erp/audit-section"

type ErpTab = "orders" | "after-sales" | "settlements" | "reconciliation" | "audit"

const TABS: Array<{ key: ErpTab; label: string }> = [
  { key: "orders", label: "订单同步" },
  { key: "after-sales", label: "售后同步" },
  { key: "settlements", label: "周期结算" },
  { key: "reconciliation", label: "对账报告" },
  { key: "audit", label: "操作审计" },
]

const ErpConsolePage = () => {
  const [activeTab, setActiveTab] = useState<ErpTab>("orders")

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <Heading level="h1">ERP 集成运营台</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              Medusa 订单 / 售后与 OFBiz 同步监控、失败重试、日 / 窗口对账与差异下钻（M4）
            </Text>
          </div>
        </div>

        <div className="flex gap-x-1 overflow-x-auto px-4 pt-2">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={
                activeTab === tab.key
                  ? "whitespace-nowrap border-b-2 border-ui-border-interactive px-4 py-2 text-sm font-medium text-ui-fg-base"
                  : "whitespace-nowrap px-4 py-2 text-sm text-ui-fg-subtle hover:text-ui-fg-base"
              }
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "orders" && <OrderSyncSection />}
        {activeTab === "after-sales" && <AfterSalesSection />}
        {activeTab === "settlements" && <SettlementSection />}
        {activeTab === "reconciliation" && <ReconciliationSection />}
        {activeTab === "audit" && <AuditSection />}
      </Container>
    </div>
  )
}

export const config = defineRouteConfig({
  label: "ERP 集成运营台",
  icon: CloudArrowUp,
})

export default ErpConsolePage
