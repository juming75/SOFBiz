/**
 * ONB-1 商家入驻审核台 - 申请详情与审核动作页
 * （Medusa Admin 文件路由 /app/onboarding/:applicationNo）。
 * 展示主体 / 联系 / 类目 / 资质元数据 / 审核流水 / 开店产物，
 * 并按九态状态机渲染受理、补正、通过、驳回、重试开通动作。
 * 本页不导出 defineRouteConfig，因此不会在侧边栏生成额外菜单项。
 */

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Link, useParams } from "react-router-dom"
import { ArrowLeft, ArrowPath } from "@medusajs/icons"
import { Alert, Button, Container, Heading, Skeleton, Text, toast } from "@medusajs/ui"
import {
  OnbApiError,
  approveApplication,
  acceptApplication,
  formatDateTime,
  getApplication,
  rejectApplication,
  requestSupplement,
  retryProvision,
} from "../../../components/onboarding/api"
import { ApplicationStatusBadge, StoreTypeBadge } from "../../../components/onboarding/badges"
import {
  ReviewActionDialog,
  REVIEW_ACTION_META,
  type CommentActionKind,
} from "../../../components/onboarding/action-dialog"
import {
  CategoryList,
  InfoField,
  ProvisionErrorAlert,
  ProvisionRefCard,
  QualificationsTable,
  ReviewTimeline,
} from "../../../components/onboarding/detail-sections"
import type { OnbApplicationDetail } from "../../../components/onboarding/types"

/** 分区容器：标题行 + 内容 */
function Section({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section>
      <div className="border-b border-ui-border-base px-6 py-3">
        <Text size="small" weight="plus" className="text-ui-fg-base">
          {title}
        </Text>
      </div>
      {children}
    </section>
  )
}

/** 判断是否为状态冲突（40916 / HTTP 409） */
function isConflictError(e: unknown): boolean {
  return e instanceof OnbApiError && (e.code === 40916 || e.httpStatus === 409)
}

/** 判断是否为开店 / 服务端失败（50001 / HTTP 5xx） */
function isServerError(e: unknown): boolean {
  return e instanceof OnbApiError && (e.code === 50001 || e.httpStatus >= 500)
}

const ApplicationDetailPage = () => {
  const params = useParams<{ applicationNo: string }>()
  const applicationNo = params.applicationNo ?? ""

  const [detail, setDetail] = useState<OnbApplicationDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const [dialogAction, setDialogAction] = useState<CommentActionKind | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)

  const loadDetail = useCallback(
    async (showLoading: boolean) => {
      if (!applicationNo) {
        setLoadError("路由缺少申请单号")
        setLoading(false)
        return
      }
      if (showLoading) setLoading(true)
      setLoadError(null)
      try {
        const application = await getApplication(applicationNo)
        setDetail(application)
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "审核详情加载失败")
      } finally {
        setLoading(false)
      }
    },
    [applicationNo]
  )

  useEffect(() => {
    void loadDetail(true)
  }, [loadDetail, reloadToken])

  const handleRefresh = () => {
    setReloadToken((token) => token + 1)
  }

  const closeDialog = () => {
    if (submitting) return
    setDialogAction(null)
    setActionError(null)
  }

  /** 弹窗动作（受理 / 补正 / 通过 / 驳回）统一提交与错误分支 */
  const handleDialogSubmit = async (action: CommentActionKind, comment: string) => {
    setSubmitting(true)
    setActionError(null)
    try {
      if (action === "accept") {
        await acceptApplication(applicationNo, comment)
      } else if (action === "supplement-request") {
        await requestSupplement(applicationNo, comment)
      } else if (action === "approve") {
        await approveApplication(applicationNo, comment)
      } else {
        await rejectApplication(applicationNo, comment)
      }
      toast.success(REVIEW_ACTION_META[action].successMessage)
      setDialogAction(null)
      await loadDetail(false)
    } catch (e) {
      if (isConflictError(e)) {
        // 40916：申请状态已被他人 / 其他会话变更，提示并以服务端最新状态重渲染动作区
        toast.error("申请状态已变更，已刷新")
        setDialogAction(null)
        await loadDetail(false)
      } else if (isServerError(e)) {
        // 50001：开店编排失败，主单应已落 PROV_FAILED，刷新后展示失败原因与重试按钮
        toast.error(e instanceof Error ? e.message : "开店失败，可在页面刷新后重试开通")
        setDialogAction(null)
        await loadDetail(false)
      } else {
        // 42259 意见必填 / 40311 无权限等：留在弹窗内展示后端 message
        setActionError(e instanceof Error ? e.message : "操作失败，请稍后重试")
      }
    } finally {
      setSubmitting(false)
    }
  }

  /** 直接重试开店（PROV_FAILED / APPROVED / PROVISIONING） */
  const handleRetryProvision = async () => {
    if (retrying) return
    setRetrying(true)
    try {
      await retryProvision(applicationNo)
      toast.success("已重新触发开店编排")
      await loadDetail(false)
    } catch (e) {
      if (isConflictError(e)) {
        toast.error("申请状态已变更，已刷新")
        await loadDetail(false)
      } else if (isServerError(e)) {
        toast.error(e instanceof Error ? e.message : "开店失败，请查看失败原因后再次重试")
        await loadDetail(false)
      } else {
        toast.error(e instanceof Error ? e.message : "重试开通失败")
      }
    } finally {
      setRetrying(false)
    }
  }

  // 首次加载骨架屏
  if (loading && !detail) {
    return (
      <div className="flex flex-col gap-y-4 py-4">
        <Container className="flex flex-col gap-y-4 p-6">
          <Skeleton className="h-8 w-72" />
          <Skeleton className="h-5 w-48" />
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {Array.from({ length: 8 }).map((_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        </Container>
      </div>
    )
  }

  // 首次加载失败（40311 无权限 / 40433 不存在或无权 / 网络错误）
  if (loadError && !detail) {
    return (
      <div className="flex flex-col gap-y-4 py-4">
        <Link
          to="/onboarding"
          className="inline-flex items-center gap-x-1 text-sm text-ui-fg-subtle hover:text-ui-fg-base"
        >
          <ArrowLeft />
          返回审核队列
        </Link>
        <Container className="p-6">
          <Alert variant="error">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm">{loadError}</span>
              <Button type="button" size="small" variant="secondary" onClick={handleRefresh}>
                重试
              </Button>
            </div>
          </Alert>
        </Container>
      </div>
    )
  }

  if (!detail) return null

  const status = detail.statusId ?? ""
  const actionBusy = submitting || retrying
  const brands = (detail.brandNames ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
  const agreementAccepted =
    detail.agreementAccepted === "Y" || detail.agreementAccepted === true

  /** 按状态机渲染审核操作区 */
  const renderActionBar = () => {
    const trigger = (action: CommentActionKind, label: string, variant: "primary" | "secondary" | "danger") => (
      <Button
        key={action}
        type="button"
        size="small"
        variant={variant}
        disabled={actionBusy || dialogAction !== null}
        onClick={() => {
          setActionError(null)
          setDialogAction(action)
        }}
      >
        {label}
      </Button>
    )

    if (status === "SUBMITTED") {
      return (
        <div className="flex flex-wrap items-center gap-2">
          {trigger("accept", "受理", "primary")}
          {trigger("reject", "驳回", "danger")}
          <Text size="small" className="text-ui-fg-subtle">
            受理后进入审核中；驳回需填写原因。
          </Text>
        </div>
      )
    }

    if (status === "REVIEWING") {
      return (
        <div className="flex flex-wrap items-center gap-2">
          {trigger("supplement-request", "要求补正", "secondary")}
          {trigger("approve", "审核通过", "primary")}
          {trigger("reject", "驳回", "danger")}
        </div>
      )
    }

    if (status === "SUPPLEMENT") {
      return (
        <div className="flex flex-col gap-y-2">
          <Text size="small" className="text-ui-fg-subtle">
            申请已进入「待补正」，需等待申请人补充材料并重新提交（回到待受理）。审核员可驳回，或刷新查看最新状态。
          </Text>
          <div className="flex flex-wrap items-center gap-2">
            {trigger("reject", "驳回", "danger")}
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={actionBusy}
              onClick={handleRefresh}
            >
              <ArrowPath />
              刷新最新状态
            </Button>
          </div>
        </div>
      )
    }

    if (status === "PROV_FAILED") {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            isLoading={retrying}
            disabled={actionBusy}
            onClick={() => void handleRetryProvision()}
          >
            {!retrying ? <ArrowPath /> : null}
            重试开通
          </Button>
          {trigger("approve", "再次通过", "secondary")}
          <Text size="small" className="text-ui-fg-subtle">
            开店编排失败后可重试或再次执行通过，编排步骤先查后建、幂等安全。
          </Text>
        </div>
      )
    }

    if (status === "APPROVED" || status === "PROVISIONING") {
      return (
        <div className="flex flex-col gap-y-2">
          <Text size="small" className="text-ui-fg-subtle">
            {status === "PROVISIONING"
              ? "开店编排进行中；若长时间停留在该状态，可触发卡单补偿重试（幂等）。"
              : "已审核通过，开店编排可能仍在执行；如未自动完成可手动重试开通。"}
          </Text>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="small"
              variant="secondary"
              isLoading={retrying}
              disabled={actionBusy}
              onClick={() => void handleRetryProvision()}
            >
              {!retrying ? <ArrowPath /> : null}
              重试开通
            </Button>
          </div>
        </div>
      )
    }

    if (status === "ACTIVE") {
      return (
        <Alert variant="success">
          该申请已完成开店（ACTIVE，终态），开通时间：
          {formatDateTime(detail.activatedAt)}；企业 Party ID：
          {detail.merchantPartyId || "-"}。
        </Alert>
      )
    }

    if (status === "REJECTED") {
      return (
        <Alert variant="error">
          该申请已驳回（REJECTED，终态）。驳回原因：
          {detail.reviewComment || "未填写"}
        </Alert>
      )
    }

    return (
      <Text size="small" className="text-ui-fg-subtle">
        当前状态（{status || "未知"}）下审核台无可用动作；草稿需由申请人提交后进入队列。
      </Text>
    )
  }

  return (
    <div className="flex flex-col gap-y-4 py-4">
      {/* 返回 + 标题 + 刷新 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-y-2">
          <Link
            to="/onboarding"
            className="inline-flex items-center gap-x-1 text-sm text-ui-fg-subtle hover:text-ui-fg-base"
          >
            <ArrowLeft />
            返回审核队列
          </Link>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Heading level="h1" className="font-mono text-xl">
              {detail.applicationNo}
            </Heading>
            <ApplicationStatusBadge status={detail.statusId} />
            <StoreTypeBadge storeType={detail.storeType} />
          </div>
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

      {/* 刷新失败但已有详情时的内联提示 */}
      {loadError ? (
        <Alert variant="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm">{loadError}</span>
            <Button type="button" size="small" variant="secondary" onClick={handleRefresh}>
              重试
            </Button>
          </div>
        </Alert>
      ) : null}

      {/* 开店失败原文 + 重试开通 */}
      {detail.provisionError ? (
        <ProvisionErrorAlert
          message={detail.provisionError}
          canRetry={status === "PROV_FAILED"}
          retrying={retrying}
          onRetry={() => void handleRetryProvision()}
        />
      ) : null}

      {/* 审核操作区（按状态机） */}
      <Container className="p-6">
        <div className="flex flex-col gap-y-4">
          <Text size="small" weight="plus" className="text-ui-fg-base">
            审核操作
          </Text>
          {renderActionBar()}
        </div>
      </Container>

      {/* 主体信息 */}
      <Container className="p-0">
        <Section title="主体信息">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 p-6 md:grid-cols-2">
            <InfoField label="企业名称" value={detail.enterpriseName} />
            <InfoField label="统一社会信用代码（USCC）" value={detail.uscc} mono />
            <InfoField label="营业执照号" value={detail.businessLicenseNo} mono />
            <InfoField label="法定代表人" value={detail.legalPersonName} />
            <InfoField label="店铺名称" value={detail.shopName} />
            <InfoField
              label="店型"
              value={<StoreTypeBadge storeType={detail.storeType} />}
            />
            <InfoField
              label="品牌"
              value={
                brands.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {brands.map((brand) => (
                      <span
                        key={brand}
                        className="rounded-md border border-ui-border-base bg-ui-bg-subtle px-2 py-0.5 text-xs"
                      >
                        {brand}
                      </span>
                    ))}
                  </div>
                ) : (
                  "-"
                )
              }
            />
            <InfoField
              label="入驻协议"
              value={
                <span className={agreementAccepted ? "text-ui-fg-base" : "text-ui-fg-error"}>
                  {agreementAccepted
                    ? "已同意《入驻服务协议》（ONB-1-DRAFT，文本待法务确认）"
                    : "未同意"}
                </span>
              }
            />
            <InfoField label="注册地址" value={detail.registeredAddress} full />
          </dl>
        </Section>

        <Section title="联系信息">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-4 p-6 md:grid-cols-3">
            <InfoField label="联系人" value={detail.contactName} />
            <InfoField label="联系电话" value={detail.contactPhone} mono />
            <InfoField label="联系邮箱" value={detail.contactEmail} mono />
          </dl>
        </Section>

        <Section title="经营类目">
          <div className="p-6">
            <CategoryList
              categories={detail.categories}
              categoryCodes={detail.categoryCodes}
            />
          </div>
        </Section>

        <Section title="资质材料（仅元数据）">
          <div className="p-6">
            <QualificationsTable items={detail.qualifications} />
          </div>
        </Section>

        <Section title="审核流水">
          <div className="p-6">
            <ReviewTimeline logs={detail.logs} />
          </div>
        </Section>

        {detail.provisionRef || detail.merchantPartyId ? (
          <Section title="开店产物">
            <div className="p-6">
              <ProvisionRefCard
                provisionRef={detail.provisionRef}
                merchantPartyId={detail.merchantPartyId}
              />
            </div>
          </Section>
        ) : null}

        {detail.reviewComment || detail.supplementNote || detail.reviewerUserLoginId ? (
          <Section title="最近审核痕迹">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-4 p-6 md:grid-cols-2">
              <InfoField label="最近审核员" value={detail.reviewerUserLoginId} mono />
              <InfoField label="审核时间" value={formatDateTime(detail.reviewedAt ?? detail.decidedAt)} />
              <InfoField label="最近审核意见" value={detail.reviewComment} full />
              <InfoField label="最近补正要求" value={detail.supplementNote} full />
            </dl>
          </Section>
        ) : null}
      </Container>

      {/* 审核动作弹窗（受理 / 补正 / 通过 / 驳回） */}
      <ReviewActionDialog
        action={dialogAction}
        submitting={submitting}
        serverError={actionError}
        onClose={closeDialog}
        onSubmit={(action, comment) => void handleDialogSubmit(action, comment)}
      />
    </div>
  )
}

export default ApplicationDetailPage
