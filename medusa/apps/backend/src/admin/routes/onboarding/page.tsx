/**
 * ONB-1 商家入驻审核台 - 审核队列页（Medusa Admin 文件路由 /app/onboarding）。
 * 状态 Tabs + 店型 / 关键词筛选 + 分页表格，数据真实来自 /admin/onboarding/applications。
 * 菜单通过 defineRouteConfig 自动注册到 Admin 侧边栏，无需集中菜单配置。
 */

import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import {
  ArrowPath,
  BuildingStorefront,
  ChevronLeft,
  ChevronRight,
  MagnifyingGlass,
} from "@medusajs/icons"
import { Alert, Button, Container, Heading, Skeleton, Table, Tabs, Text } from "@medusajs/ui"
import { listApplications, formatDateTime } from "../../components/onboarding/api"
import { ApplicationStatusBadge, StoreTypeBadge } from "../../components/onboarding/badges"
import {
  QUEUE_STATUS_TABS,
  STORE_TYPE_FILTER_OPTIONS,
  type OnbApplicationListData,
} from "../../components/onboarding/types"

const PAGE_SIZE = 20

const inputClass =
  "w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 py-1.5 text-sm text-ui-fg-base outline-none focus:border-ui-border-interactive"

const OnboardingQueuePage = () => {
  // 状态 Tab（ALL 时不传 status）
  const [tab, setTab] = useState("ALL")
  // 筛选栏草稿值与已应用值（点查询 / 回车后才生效）
  const [storeTypeDraft, setStoreTypeDraft] = useState("")
  const [keywordDraft, setKeywordDraft] = useState("")
  const [appliedStoreType, setAppliedStoreType] = useState("")
  const [appliedKeyword, setAppliedKeyword] = useState("")
  const [page, setPage] = useState(1)
  const [reloadToken, setReloadToken] = useState(0)

  const [data, setData] = useState<OnbApplicationListData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const activeStatus = QUEUE_STATUS_TABS.find((item) => item.value === tab)?.status

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await listApplications({
        status: activeStatus,
        storeType: appliedStoreType || undefined,
        keyword: appliedKeyword || undefined,
        page,
        pageSize: PAGE_SIZE,
      })
      setData(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核队列加载失败")
    } finally {
      setLoading(false)
    }
  }, [activeStatus, appliedStoreType, appliedKeyword, page, reloadToken])

  useEffect(() => {
    void load()
  }, [load])

  const handleTabChange = (value: string) => {
    setTab(value)
    setPage(1)
  }

  const handleSearch = () => {
    setAppliedStoreType(storeTypeDraft)
    setAppliedKeyword(keywordDraft.trim())
    setPage(1)
  }

  const handleReset = () => {
    setStoreTypeDraft("")
    setKeywordDraft("")
    setAppliedStoreType("")
    setAppliedKeyword("")
    setPage(1)
  }

  const handleRefresh = () => {
    setReloadToken((token) => token + 1)
  }

  const applications = data?.applications ?? []
  const total = data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const canPreviousPage = page > 1
  const canNextPage = page < pageCount

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        {/* 顶部页头 */}
        <div className="flex flex-wrap items-start justify-between gap-3 px-6 py-4">
          <div className="flex flex-col gap-y-1">
            <Heading level="h1">商家入驻审核</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              平台商家入驻申请队列：受理、要求补正、审核通过开店与驳回（ONB-1）
            </Text>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={handleRefresh}
            isLoading={loading}
          >
            {!loading ? <ArrowPath /> : null}
            刷新
          </Button>
        </div>

        {/* 状态筛选 Tabs */}
        <div className="overflow-x-auto px-4 pt-3">
          <Tabs value={tab} onValueChange={handleTabChange}>
            <Tabs.List className="flex-nowrap">
              {QUEUE_STATUS_TABS.map((item) => (
                <Tabs.Trigger
                  key={item.value}
                  value={item.value}
                  className="whitespace-nowrap"
                >
                  {item.label}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          </Tabs>
        </div>

        {/* 店型 / 关键词筛选栏 */}
        <div className="flex flex-wrap items-end gap-2 px-6 py-4">
          <label className="flex w-48 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            店型
            <select
              className={inputClass}
              value={storeTypeDraft}
              onChange={(e) => setStoreTypeDraft(e.target.value)}
            >
              {STORE_TYPE_FILTER_OPTIONS.map((option) => (
                <option key={option.value || "ALL"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-64 flex-1 flex-col gap-y-1 text-xs text-ui-fg-subtle">
            关键词
            <input
              className={inputClass}
              value={keywordDraft}
              placeholder="申请单号 / 店铺名 / 企业名 / USCC / 联系人，回车查询"
              onChange={(e) => setKeywordDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSearch()
              }}
            />
          </label>
          <Button type="button" size="small" variant="secondary" onClick={handleSearch}>
            <MagnifyingGlass />
            查询
          </Button>
          <Button type="button" size="small" variant="transparent" onClick={handleReset}>
            重置
          </Button>
        </div>

        {/* 错误态：内联 Alert + 重试 */}
        {error ? (
          <div className="px-6 pb-3">
            <Alert variant="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm">{error}</span>
                <Button type="button" size="small" variant="secondary" onClick={handleRefresh}>
                  重试
                </Button>
              </div>
            </Alert>
          </div>
        ) : null}

        {/* 队列表格 */}
        <div className="overflow-x-auto px-2">
          <Table className="min-w-[1180px]">
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>申请单号</Table.HeaderCell>
                <Table.HeaderCell>店铺名称</Table.HeaderCell>
                <Table.HeaderCell>企业名称</Table.HeaderCell>
                <Table.HeaderCell>店型</Table.HeaderCell>
                <Table.HeaderCell>USCC</Table.HeaderCell>
                <Table.HeaderCell>联系人 / 电话</Table.HeaderCell>
                <Table.HeaderCell>状态</Table.HeaderCell>
                <Table.HeaderCell>提交时间</Table.HeaderCell>
                <Table.HeaderCell>操作</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {loading
                ? Array.from({ length: 6 }).map((_, index) => (
                    <Table.Row key={`skeleton-${index}`}>
                      <td colSpan={9} className="py-2 pr-6">
                        <Skeleton className="h-6 w-full" />
                      </td>
                    </Table.Row>
                  ))
                : null}

              {!loading && applications.length === 0 ? (
                <Table.Row>
                  <td colSpan={9}>
                    <div className="py-10 text-center">
                      <Text size="small" className="text-ui-fg-subtle">
                        暂无符合条件的入驻申请，可调整状态 Tab 或筛选条件后重试。
                      </Text>
                    </div>
                  </td>
                </Table.Row>
              ) : null}

              {!loading
                ? applications.map((application) => (
                    <Table.Row key={application.applicationNo}>
                      <Table.Cell className="whitespace-nowrap">
                        <Link
                          to={`/onboarding/${encodeURIComponent(application.applicationNo)}`}
                          className="font-mono text-xs text-ui-fg-interactive hover:underline"
                        >
                          {application.applicationNo}
                        </Link>
                      </Table.Cell>
                      <Table.Cell className="max-w-[160px]">
                        <span className="block truncate font-medium" title={application.shopName ?? ""}>
                          {application.shopName || "-"}
                        </span>
                      </Table.Cell>
                      <Table.Cell className="max-w-[200px]">
                        <span
                          className="block truncate text-xs"
                          title={application.enterpriseName ?? ""}
                        >
                          {application.enterpriseName || "-"}
                        </span>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <StoreTypeBadge storeType={application.storeType} />
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap font-mono text-xs">
                        {application.uscc || "-"}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <div className="text-xs">{application.contactName || "-"}</div>
                        <div className="font-mono text-[11px] text-ui-fg-subtle">
                          {application.contactPhone || "-"}
                        </div>
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <ApplicationStatusBadge status={application.statusId} />
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap text-xs text-ui-fg-subtle">
                        {formatDateTime(application.submittedAt ?? application.createdDate)}
                      </Table.Cell>
                      <Table.Cell className="whitespace-nowrap">
                        <Link
                          to={`/onboarding/${encodeURIComponent(application.applicationNo)}`}
                          className="text-sm text-ui-fg-interactive hover:underline"
                        >
                          审核
                        </Link>
                      </Table.Cell>
                    </Table.Row>
                  ))
                : null}
            </Table.Body>
          </Table>
        </div>

        {/* 分页 */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3">
          <Text size="small" className="text-ui-fg-subtle">
            共 {total} 条 · 第 {page} / {pageCount} 页（每页 {PAGE_SIZE} 条）
          </Text>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={!canPreviousPage || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft />
              上一页
            </Button>
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={!canNextPage || loading}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
            >
              下一页
              <ChevronRight />
            </Button>
          </div>
        </div>
      </Container>
    </div>
  )
}

export const config = defineRouteConfig({
  label: "商家入驻审核",
  icon: BuildingStorefront,
})

export default OnboardingQueuePage
