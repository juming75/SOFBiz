/**
 * ONB-1 审核动作弹窗：受理（备注选填）/ 要求补正（意见必填）/
 * 通过（确认开店编排提示，备注选填）/ 驳回（原因必填）。
 * 使用 @medusajs/ui 的 FocusModal（v4 中即 Modal 能力），受控 open；
 * 提交中禁用取消与确认，避免重复提交。
 */

import { useEffect, useState } from "react"
import { Alert, Button, FocusModal, Text, Textarea } from "@medusajs/ui"
import type { ReviewActionKind } from "./api"

export type CommentActionKind = Exclude<ReviewActionKind, "provision-retry">

interface ActionMeta {
  title: string
  description: string
  /** 顶部高亮提示（通过动作的开店编排说明） */
  notice?: string
  commentLabel: string
  placeholder: string
  required: boolean
  confirmText: string
  variant: "primary" | "danger"
  /** 动作成功后的 Toaster 文案 */
  successMessage: string
}

export const REVIEW_ACTION_META: Record<CommentActionKind, ActionMeta> = {
  accept: {
    title: "受理入驻申请",
    description: "受理后申请状态由「待受理」进入「审核中」，并记录受理流水。",
    commentLabel: "受理备注（选填）",
    placeholder: "可填写初步审核备注，例如材料已齐备、开始审核…",
    required: false,
    confirmText: "确认受理",
    variant: "primary",
    successMessage: "已受理，申请进入审核中",
  },
  "supplement-request": {
    title: "要求申请人补正",
    description: "补正意见将展示给申请人；申请人补充 / 修正后可重新提交，申请回到「待受理」。",
    commentLabel: "补正意见（必填）",
    placeholder: "请明确列出需要补充或修正的材料、信息，例如：请补充品牌授权书并完善注册地址…",
    required: true,
    confirmText: "发送补正要求",
    variant: "primary",
    successMessage: "已发送补正要求，申请进入待补正",
  },
  approve: {
    title: "审核通过并触发开店",
    description: "确认材料与资质符合平台入驻要求后通过申请。",
    notice:
      "通过后将自动创建企业 Party（PARTY_GROUP + MARKET_SELLER 角色 + USCC 标识）、将申请人加入 CARPAI_SELLER 用户组、创建 SELLER 租户档案（CarpaiTenantProfile）与 ProductStore（含 VENDOR 角色），开店编排幂等可重试。",
    commentLabel: "审核备注（选填）",
    placeholder: "可填写通过意见，例如：材料齐全，审核通过…",
    required: false,
    confirmText: "确认通过并开通",
    variant: "primary",
    successMessage: "审核通过，开店编排已完成",
  },
  reject: {
    title: "驳回入驻申请",
    description: "驳回为终态动作，驳回后该申请不可再执行审核动作；申请人如需入驻需重新发起申请。",
    commentLabel: "驳回原因（必填）",
    placeholder: "请填写明确的驳回原因，例如：USCC 校验不通过且无法核实、缺少必备资质…",
    required: true,
    confirmText: "确认驳回",
    variant: "danger",
    successMessage: "申请已驳回",
  },
}

interface ReviewActionDialogProps {
  /** 当前打开的动作；null 表示关闭 */
  action: CommentActionKind | null
  submitting: boolean
  /** 服务端返回的错误 message（如 42259 校验信息），展示在弹窗内 */
  serverError?: string | null
  onClose: () => void
  onSubmit: (action: CommentActionKind, comment: string) => void
}

export function ReviewActionDialog({
  action,
  submitting,
  serverError,
  onClose,
  onSubmit,
}: ReviewActionDialogProps) {
  const [comment, setComment] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)

  // 每次切换动作 / 重新打开时清空草稿与前端校验错误
  useEffect(() => {
    if (action) {
      setComment("")
      setFieldError(null)
    }
  }, [action])

  const meta = action ? REVIEW_ACTION_META[action] : null

  const handleSubmit = () => {
    if (!action || !meta || submitting) return
    const trimmed = comment.trim()
    if (meta.required && !trimmed) {
      setFieldError("该意见为必填项，不能为空")
      return
    }
    setFieldError(null)
    onSubmit(action, trimmed)
  }

  return (
    <FocusModal
      open={action !== null}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose()
      }}
    >
      <FocusModal.Content className="sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[85vh] sm:w-[520px]">
        <FocusModal.Header />
        {meta && action ? (
          <FocusModal.Body className="flex min-h-0 flex-col gap-y-4 overflow-y-auto px-6 py-5">
            <div className="flex flex-col gap-y-1">
              <FocusModal.Title className="text-lg font-medium text-ui-fg-base">
                {meta.title}
              </FocusModal.Title>
              <FocusModal.Description className="text-sm text-ui-fg-subtle">
                {meta.description}
              </FocusModal.Description>
            </div>

            {meta.notice ? (
              <Alert variant="info" className="text-left">
                {meta.notice}
              </Alert>
            ) : null}

            {serverError ? (
              <Alert variant="error" className="text-left">
                {serverError}
              </Alert>
            ) : null}

            <div className="flex flex-col gap-y-2">
              <label
                htmlFor="onb-review-action-comment"
                className="text-xs font-medium text-ui-fg-subtle"
              >
                {meta.commentLabel}
              </label>
              <Textarea
                id="onb-review-action-comment"
                rows={5}
                value={comment}
                disabled={submitting}
                placeholder={meta.placeholder}
                onChange={(e) => {
                  setComment(e.target.value)
                  if (fieldError) setFieldError(null)
                }}
              />
              {fieldError ? (
                <Text size="xsmall" className="text-ui-fg-error">
                  {fieldError}
                </Text>
              ) : null}
            </div>
          </FocusModal.Body>
        ) : null}
        <FocusModal.Footer>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={onClose}
            disabled={submitting}
          >
            取消
          </Button>
          <Button
            type="button"
            variant={meta?.variant ?? "primary"}
            size="small"
            isLoading={submitting}
            disabled={!action}
            onClick={handleSubmit}
          >
            {meta?.confirmText ?? "确认"}
          </Button>
        </FocusModal.Footer>
      </FocusModal.Content>
    </FocusModal>
  )
}
