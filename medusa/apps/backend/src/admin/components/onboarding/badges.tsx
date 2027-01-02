/**
 * ONB-1 审核台状态 / 店型徽章。
 * 状态色调严格按契约：草稿灰、待受理/审核中蓝、待补正橙、已通过紫、
 * 开店中青、已开店绿、开店失败/已驳回红。
 * @medusajs/ui 的 StatusBadge 仅提供 green/red/orange/blue/purple/grey 六种色调，
 * 因此 PROVISIONING（青）按 StatusBadge 的结构自绘青色圆点版本。
 */

import { Badge, StatusBadge } from "@medusajs/ui"
import { statusLabel, storeTypeLabel } from "./types"

type StatusColor = "green" | "red" | "orange" | "blue" | "purple" | "grey"

const STATUS_COLOR_MAP: Record<string, StatusColor> = {
  DRAFT: "grey",
  SUBMITTED: "blue",
  REVIEWING: "blue",
  SUPPLEMENT: "orange",
  APPROVED: "purple",
  ACTIVE: "green",
  PROV_FAILED: "red",
  REJECTED: "red",
}

export function ApplicationStatusBadge({ status }: { status?: string | null }) {
  const key = status ?? ""
  const label = statusLabel(key)

  if (key === "PROVISIONING") {
    return (
      <span className="txt-compact-xsmall-plus box-border inline-flex w-fit select-none items-center gap-x-1.5 overflow-hidden rounded-md border border-ui-border-base bg-ui-bg-subtle py-0 pl-1.5 pr-1.5 leading-none text-ui-fg-subtle">
        <span
          aria-hidden
          className="h-2 w-2 shrink-0 rounded-xs"
          style={{ backgroundColor: "#0891b2" }}
        />
        {label}
      </span>
    )
  }

  return <StatusBadge color={STATUS_COLOR_MAP[key] ?? "grey"}>{label}</StatusBadge>
}

const STORE_TYPE_COLOR_MAP: Record<string, "blue" | "purple" | "orange" | "grey"> = {
  FACTORY: "blue",
  DEALER: "purple",
  CATEGORY: "orange",
}

export function StoreTypeBadge({ storeType }: { storeType?: string | null }) {
  if (!storeType) {
    return <Badge size="2xsmall" color="grey">-</Badge>
  }
  return (
    <Badge size="2xsmall" color={STORE_TYPE_COLOR_MAP[storeType] ?? "grey"}>
      {storeTypeLabel(storeType)}
    </Badge>
  )
}
