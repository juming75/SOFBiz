/**
 * ONB-1 申请详情页的只读区块集合：
 * 描述列表字段、开店失败 Alert、经营类目、资质元数据表、审核流水时间线、开店产物。
 * 所有数据均来自 GET /admin/onboarding/applications/{applicationNo}。
 */

import { useMemo, useState, type ReactNode } from "react"
import { ArrowPath } from "@medusajs/icons"
import { Alert, Badge, Button, Table, Text, clx } from "@medusajs/ui"
import { formatDateTime, formatFileSize, formatDate } from "./api"
import {
  operatorRoleLabel,
  qualStatusLabel,
  qualTypeLabel,
  logActionLabel,
  type OnbApplicationCategory,
  type OnbQualification,
  type OnbReviewLog,
} from "./types"

/** 描述列表字段（配合 dl grid 使用） */
export function InfoField({
  label,
  value,
  mono,
  full,
}: {
  label: string
  value?: ReactNode
  mono?: boolean
  full?: boolean
}) {
  const isEmpty = value === null || value === undefined || value === ""
  return (
    <div className={clx("flex min-w-0 flex-col gap-y-1", full && "md:col-span-2")}>
      <dt className="text-xs text-ui-fg-subtle">{label}</dt>
      <dd
        className={clx(
          "break-words text-sm text-ui-fg-base",
          mono && "font-mono text-xs leading-5"
        )}
      >
        {isEmpty ? "-" : value}
      </dd>
    </div>
  )
}

/** 开店失败原文 Alert：默认截断，可展开；PROV_FAILED 时提供重试入口 */
export function ProvisionErrorAlert({
  message,
  canRetry,
  retrying,
  onRetry,
}: {
  message?: string | null
  canRetry: boolean
  retrying: boolean
  onRetry: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  if (!message) return null
  const needClamp = message.length > 120

  return (
    <Alert variant="error">
      <div className="flex flex-col gap-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-y-1">
            <Text size="small" weight="plus" className="text-ui-fg-error">
              最近一次开店编排失败（申请已置为「开店失败」，问题排除后可重试，编排幂等不会重复建店）
            </Text>
            <pre
              className={clx(
                "whitespace-pre-wrap break-words font-sans text-xs leading-5 text-ui-fg-base",
                !expanded && needClamp && "line-clamp-3"
              )}
            >
              {message}
            </pre>
            {needClamp ? (
              <Button
                type="button"
                variant="transparent"
                size="small"
                className="self-start px-0"
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? "收起" : "展开全部"}
              </Button>
            ) : null}
          </div>
          {canRetry ? (
            <Button
              type="button"
              variant="danger"
              size="small"
              isLoading={retrying}
              disabled={retrying}
              onClick={onRetry}
            >
              {!retrying ? <ArrowPath /> : null}
              重试开通
            </Button>
          ) : null}
        </div>
      </div>
    </Alert>
  )
}

/** 经营类目：优先用子表 categories，缺省时回退解析 categoryCodes 原始串 */
export function CategoryList({
  categories,
  categoryCodes,
}: {
  categories?: OnbApplicationCategory[] | null
  categoryCodes?: string | null
}) {
  const items: Array<{ code: string; name?: string | null }> = useMemo(() => {
    if (categories && categories.length > 0) {
      return categories.map((c) => ({ code: c.categoryCode, name: c.categoryName }))
    }
    return (categoryCodes ?? "")
      .split(",")
      .map((code) => code.trim())
      .filter(Boolean)
      .map((code) => ({ code, name: null }))
  }, [categories, categoryCodes])

  if (items.length === 0) {
    return <Text size="small" className="text-ui-fg-subtle">未登记经营类目。</Text>
  }

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <Badge key={item.code} size="small" color="blue">
          {item.name ? `${item.name}（${item.code}）` : item.code}
        </Badge>
      ))}
    </div>
  )
}

/** 资质材料元数据表（无文件流下载，ONB-1 仅展示元数据） */
export function QualificationsTable({ items }: { items?: OnbQualification[] | null }) {
  if (!items || items.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-ui-border-base p-5 text-center">
        <Text size="small" className="text-ui-fg-subtle">
          暂无资质材料元数据。资质文件预览 / 下载通道将在后续版本开放。
        </Text>
      </div>
    )
  }

  return (
    <div className="overflow-x-auto rounded-md border border-ui-border-base">
      <Table className="min-w-[860px]">
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>类型</Table.HeaderCell>
            <Table.HeaderCell>文件名</Table.HeaderCell>
            <Table.HeaderCell>MIME 类型</Table.HeaderCell>
            <Table.HeaderCell>大小</Table.HeaderCell>
            <Table.HeaderCell>状态</Table.HeaderCell>
            <Table.HeaderCell>到期时间</Table.HeaderCell>
            <Table.HeaderCell>审核备注</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {items.map((q) => (
            <Table.Row key={q.qualificationId}>
              <Table.Cell className="whitespace-nowrap">
                <Badge size="2xsmall" color="purple">
                  {qualTypeLabel(q.qualType)}
                </Badge>
              </Table.Cell>
              <Table.Cell className="max-w-[220px]">
                <span className="block truncate font-mono text-xs" title={q.fileName ?? ""}>
                  {q.fileName || "-"}
                </span>
              </Table.Cell>
              <Table.Cell className="whitespace-nowrap font-mono text-xs text-ui-fg-subtle">
                {q.mimeType || "-"}
              </Table.Cell>
              <Table.Cell className="whitespace-nowrap text-xs">
                {formatFileSize(q.fileSize)}
              </Table.Cell>
              <Table.Cell className="whitespace-nowrap">
                <Badge size="2xsmall" color={q.statusId === "REJECTED" ? "red" : "green"}>
                  {qualStatusLabel(q.statusId)}
                </Badge>
              </Table.Cell>
              <Table.Cell className="whitespace-nowrap text-xs">
                {q.expireDate ? formatDate(q.expireDate) : "长期 / 未设置"}
              </Table.Cell>
              <Table.Cell className="max-w-[200px]">
                <span className="block text-xs text-ui-fg-subtle" title={q.reviewNote ?? ""}>
                  {q.reviewNote || "-"}
                </span>
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </div>
  )
}

/** 审核流水时间线（按时间正序，最早在顶部） */
export function ReviewTimeline({ logs }: { logs?: OnbReviewLog[] | null }) {
  const ordered = useMemo(() => {
    const timeOf = (value?: string | null) => {
      if (!value) return 0
      const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value)
        ? value.replace(" ", "T")
        : value
      const t = new Date(normalized).getTime()
      return Number.isNaN(t) ? 0 : t
    }
    return [...(logs ?? [])].sort(
      (a, b) =>
        timeOf(a.createdStamp) - timeOf(b.createdStamp) ||
        String(a.reviewLogId).localeCompare(String(b.reviewLogId))
    )
  }, [logs])

  if (ordered.length === 0) {
    return (
      <Text size="small" className="text-ui-fg-subtle">
        暂无审核流水。
      </Text>
    )
  }

  return (
    <ol className="flex flex-col">
      {ordered.map((log, index) => {
        const isLast = index === ordered.length - 1
        const role = operatorRoleLabel(log.operatorRole)
        return (
          <li key={log.reviewLogId} className="relative flex gap-x-3 pb-5 last:pb-0">
            {!isLast ? (
              <span
                aria-hidden
                className="absolute bottom-0 left-[5px] top-3 w-px bg-ui-border-base"
              />
            ) : null}
            <span
              aria-hidden
              className="relative z-10 mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-ui-border-interactive bg-ui-bg-base"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Text size="small" weight="plus" className="text-ui-fg-base">
                  {logActionLabel(log.action)}
                </Text>
                <span className="whitespace-nowrap font-mono text-[11px] text-ui-fg-subtle">
                  {log.fromStatusId || "?"} → {log.toStatusId || "?"}
                </span>
                <span className="whitespace-nowrap text-xs text-ui-fg-subtle">
                  {formatDateTime(log.createdStamp)}
                </span>
              </div>
              <div className="text-xs text-ui-fg-subtle">
                操作人：{log.operatorUserLoginId || "-"}
                {role ? `（${role}）` : ""}
              </div>
              {log.comment ? (
                <div className="whitespace-pre-wrap break-words rounded-md bg-ui-bg-subtle px-3 py-2 text-sm leading-5 text-ui-fg-base">
                  {log.comment}
                </div>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function stringifyValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-"
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

/** 开店产物卡片：解析 provisionRef JSON，展示关键产物 ID，并可展开原始 JSON */
export function ProvisionRefCard({
  provisionRef,
  merchantPartyId,
}: {
  provisionRef?: string | null
  merchantPartyId?: string | null
}) {
  const [showRaw, setShowRaw] = useState(false)
  const parsed = useMemo<Record<string, unknown> | null>(() => {
    if (!provisionRef) return null
    try {
      const value = JSON.parse(provisionRef) as unknown
      return value && typeof value === "object" ? (value as Record<string, unknown>) : null
    } catch {
      return null
    }
  }, [provisionRef])

  if (!provisionRef && !merchantPartyId) return null

  const hint =
    parsed && typeof parsed.storeProfileHint === "object" && parsed.storeProfileHint !== null
      ? (parsed.storeProfileHint as Record<string, unknown>)
      : null

  const fields: Array<{ label: string; value: string; mono?: boolean }> = [
    {
      label: "企业 Party ID",
      value: stringifyValue(merchantPartyId ?? parsed?.merchantPartyId),
      mono: true,
    },
    { label: "CARPAI_SELLER 用户组", value: stringifyValue(parsed?.sellerGroup) },
    { label: "SELLER 租户档案 ID", value: stringifyValue(parsed?.tenantProfileId), mono: true },
    { label: "ProductStore ID", value: stringifyValue(parsed?.productStoreId), mono: true },
  ]
  if (hint) {
    fields.push(
      { label: "投影店铺编码", value: stringifyValue(hint.code), mono: true },
      { label: "OFBiz 店铺 ID", value: stringifyValue(hint.ofbizStoreId), mono: true },
      { label: "店铺名称", value: stringifyValue(hint.name) },
      { label: "币种", value: stringifyValue(hint.currencyCode) },
      { label: "投影状态", value: stringifyValue(hint.status) }
    )
  }

  return (
    <div className="flex flex-col gap-y-3">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map((field) => (
          <InfoField key={field.label} label={field.label} value={field.value} mono={field.mono} />
        ))}
      </dl>
      {provisionRef ? (
        <div className="flex flex-col gap-y-2">
          <Button
            type="button"
            variant="transparent"
            size="small"
            className="self-start px-0"
            onClick={() => setShowRaw((v) => !v)}
          >
            {showRaw ? "收起 provisionRef 原始 JSON" : "查看 provisionRef 原始 JSON"}
          </Button>
          {showRaw ? (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-ui-border-base bg-ui-bg-subtle p-3 font-mono text-[11px] leading-5 text-ui-fg-subtle">
              {(() => {
                try {
                  return JSON.stringify(JSON.parse(provisionRef), null, 2)
                } catch {
                  return provisionRef
                }
              })()}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
