"use client"

/**
 * 申请状态页主体（/sell/status/[applicationNo]）：
 * 状态徽标与关键节点、主体只读信息、补正表单（SUPPLEMENT）、资质元数据面板、审核流水时间线。
 * 服务端页面完成首拉与 40311/40433 分支后，把详情传入本组件。
 */

import Link from "next/link"
import { useRouter } from "next/navigation"
import type { ReactNode } from "react"
import { formatDateTime, statusMeta } from "../domain"
import type { OnbApplication, OnbCategoryPreset, OnbQualType } from "../types"
import { QualificationPanel } from "./qualification-panel"
import { StatusTimeline } from "./status-timeline"
import { SupplementForm } from "./supplement-form"
import { CopyButton, StatusBadge } from "./ui"

function InfoItem({ label, value, mono = false }: { label: string; value?: ReactNode; mono?: boolean }) {
  const empty = value === undefined || value === null || value === ""
  return (
    <div className="min-w-0">
      <p className="label">{label}</p>
      <p className={`break-words text-sm text-ink ${mono ? "font-mono text-[13px]" : "font-semibold"}`}>
        {empty ? <span className="font-normal text-slate/60">—</span> : value}
      </p>
    </div>
  )
}

interface ProvisionRef {
  merchantPartyId?: string
  sellerGroup?: string
  tenantProfileId?: string
  productStoreId?: string
  storeProfileHint?: {
    code?: string
    ofbizStoreId?: string
    ofbizPartyId?: string
    name?: string
    status?: string
    currencyCode?: string
  }
}

function parseProvisionRef(raw: unknown): ProvisionRef | null {
  if (!raw || typeof raw !== "string") return null
  try {
    return JSON.parse(raw) as ProvisionRef
  } catch {
    return null
  }
}

export function StatusDetail({
  application,
  presets,
  qualTypes,
}: {
  application: OnbApplication
  presets: OnbCategoryPreset[]
  qualTypes: OnbQualType[]
}) {
  const router = useRouter()
  const app = application
  const meta = statusMeta(app.statusId)
  const provision = parseProvisionRef(app.provisionRef)

  const latestSupplementComment =
    app.supplementNote ||
    [...(app.logs ?? [])]
      .reverse()
      .find((log) => /SUPPLEMENT|补正/.test(log.action) && log.comment)?.comment ||
    ""

  return (
    <div className="space-y-8">
      {/* 顶部状态卡 */}
      <div className="border border-line bg-white p-6 sm:p-9">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <p className="eyebrow">Application No. / 申请单号</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <h1 className="break-all font-mono text-2xl font-black tracking-tight text-ink sm:text-3xl">
                {app.applicationNo}
              </h1>
              <CopyButton text={app.applicationNo} />
            </div>
            <div className="mt-4">
              <StatusBadge statusId={app.statusId} />
            </div>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate">{meta.description}</p>
          </div>
          <div className="grid w-full max-w-xs grid-cols-2 gap-4 border-t border-line pt-5 sm:border-l sm:border-t-0 sm:pl-8 sm:pt-0">
            <InfoItem label="提交时间" value={formatDateTime(app.submittedAt)} />
            <InfoItem label="审核时间" value={formatDateTime(app.reviewedAt)} />
            <InfoItem label="决定时间" value={formatDateTime(app.decidedAt)} />
            <InfoItem label="开店时间" value={formatDateTime(app.activatedAt)} />
          </div>
        </div>

        {/* 状态化行动区 */}
        {app.statusId === "DRAFT" ? (
          <div className="mt-7 flex flex-wrap items-center justify-between gap-4 border border-[#b9d2ea] bg-[#eef5fb] px-6 py-5">
            <p className="text-sm text-[#1c5d99]">
              申请仍为草稿，可继续编辑并在申请表第 4 步登记资质后提交审核。
            </p>
            <Link
              href={`/sell/apply?no=${encodeURIComponent(app.applicationNo)}`}
              className="btn-primary px-6 py-2.5 text-xs"
            >
              继续编辑 / 提交
            </Link>
          </div>
        ) : null}

        {app.statusId === "SUPPLEMENT" ? (
          <div className="mt-7 border border-[#f0d9a8] bg-[#fdf6e7] px-6 py-5">
            <p className="text-sm font-black text-[#8a5a00]">审核员要求补正</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#6b4a12]">
              {latestSupplementComment || "请根据平台要求补充或修正材料，并在下方提交补正。"}
            </p>
          </div>
        ) : null}

        {app.statusId === "PROV_FAILED" ? (
          <div className="mt-7 border border-[#f3c6c6] bg-[#fdeeee] px-6 py-5">
            <p className="text-sm font-black text-[#b42318]">开店处理中出现异常</p>
            <p className="mt-2 text-sm leading-relaxed text-[#7a271a]">
              审核已通过，但平台在自动开通店铺时出现异常。系统与审核员会进行重试，
              <span className="font-bold">无需重新提交申请</span>
              ；如长时间未恢复，请联系审核员并提供申请单号。
            </p>
            {app.provisionError ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-[11px] font-bold text-[#b42318] underline underline-offset-2">
                  查看最近一次失败摘要
                </summary>
                <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap border border-[#f3c6c6] bg-white/70 p-3 font-mono text-[11px] leading-relaxed text-[#7a271a]">
                  {app.provisionError}
                </p>
              </details>
            ) : null}
          </div>
        ) : null}

        {app.statusId === "ACTIVE" ? (
          <div className="mt-7 border border-[#bfe3cd] bg-[#edf9f1] px-6 py-5">
            <p className="text-sm font-black text-[#1d7a43]">开店成功，欢迎入驻 SOFBiz</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <InfoItem label="企业 Party ID" value={app.merchantPartyId ?? provision?.merchantPartyId} mono />
              <InfoItem label="产品店铺 ID" value={provision?.productStoreId ?? provision?.storeProfileHint?.ofbizStoreId} mono />
              <InfoItem label="租户档案 ID" value={provision?.tenantProfileId} mono />
              <InfoItem
                label="店铺名称 / 状态"
                value={
                  provision?.storeProfileHint?.name
                    ? `${provision.storeProfileHint.name}（${provision.storeProfileHint.status ?? "active"}）`
                    : "已开通"
                }
              />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-[#1d7a43]/80">
              可使用入驻经办人账号登录卖家/商户工作台完善商品与经营信息；卖家工作台入口将在 ONB-2 完善。
            </p>
          </div>
        ) : null}

        {app.statusId === "REJECTED" ? (
          <div className="mt-7 border border-[#f3c6c6] bg-[#fdeeee] px-6 py-5">
            <p className="text-sm font-black text-[#b42318]">本次申请已被驳回</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#7a271a]">
              {app.reviewComment ||
                [...(app.logs ?? [])].reverse().find((log) => log.action === "REJECT" && log.comment)?.comment ||
                "审核员未填写驳回意见，可联系平台了解详情。"}
            </p>
            <p className="mt-3 text-xs text-[#7a271a]/80">
              重新入驻需新建申请（同一统一社会信用代码的在途申请才会被拦截，驳回终态不影响重新申请）。
            </p>
          </div>
        ) : null}
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* 左列：主体/经营信息 + 补正 + 资质 */}
        <div className="space-y-8">
          <section className="border border-line bg-white p-6 sm:p-8">
            <h2 className="text-lg font-black tracking-tight text-ink">企业与主体信息</h2>
            <p className="mt-1 text-[11px] text-slate">申请人视角下证件与联系方式可能按平台脱敏规则掩码，属预期行为。</p>
            <div className="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2">
              <InfoItem label="企业名称" value={app.enterpriseName} />
              <InfoItem label="法定代表人" value={app.legalPersonName} />
              <InfoItem label="统一社会信用代码" value={app.uscc} mono />
              <InfoItem label="营业执照编号" value={app.businessLicenseNo} mono />
              <InfoItem label="注册地址" value={app.registeredAddress} />
              <InfoItem label="店铺名称" value={app.shopName} />
              <InfoItem label="店铺类型" value={app.storeType} mono />
            </div>
          </section>

          <section className="border border-line bg-white p-6 sm:p-8">
            <h2 className="text-lg font-black tracking-tight text-ink">经营与联系信息</h2>
            <div className="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2">
              <InfoItem label="联系人" value={app.contactName} />
              <InfoItem label="联系电话" value={app.contactPhone} mono />
              <InfoItem label="联系邮箱" value={app.contactEmail} mono />
              <InfoItem label="协议勾选" value={app.agreementAccepted === "Y" ? "已同意（Y）" : app.agreementAccepted ?? "—"} />
              <div className="sm:col-span-2">
                <p className="label">经营类目</p>
                {app.categories?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {app.categories.map((item) => (
                      <span key={item.categoryCode} className="border border-line bg-mist px-2.5 py-1 text-xs font-semibold text-steel">
                        {item.categoryName || item.categoryCode}
                        <span className="ml-1.5 font-mono text-[10px] text-slate/70">{item.categoryCode}</span>
                      </span>
                    ))}
                  </div>
                ) : app.categoryCodes ? (
                  <p className="text-sm font-semibold text-ink">
                    {app.categoryNames ? `${app.categoryNames}（${app.categoryCodes}）` : app.categoryCodes}
                  </p>
                ) : (
                  <p className="text-sm text-slate/60">—</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <InfoItem label="经营品牌" value={app.brandNames} />
              </div>
            </div>
          </section>

          {app.statusId === "SUPPLEMENT" ? (
            <section className="border border-[#f0d9a8] bg-white p-6 sm:p-8">
              <h2 className="text-lg font-black tracking-tight text-ink">补正并重新提交</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate">
                可修改全部申请字段与经营类目；提交后申请重新进入待受理队列，原审核流水保留。
              </p>
              <div className="mt-6">
                <SupplementForm application={app} presets={presets} />
              </div>
            </section>
          ) : null}

          <QualificationPanel
            applicationNo={app.applicationNo}
            qualTypes={qualTypes}
            initial={app.qualifications ?? []}
            storeType={app.storeType}
            onChanged={() => router.refresh()}
          />
        </div>

        {/* 右列：审核信息 + 时间线 */}
        <div className="space-y-8">
          <section className="border border-line bg-white p-6 sm:p-7">
            <h2 className="text-base font-black tracking-tight text-ink">审核信息</h2>
            <div className="mt-5 space-y-5">
              <InfoItem label="审核员" value={app.reviewerUserLoginId} mono />
              <InfoItem label="最近审核意见" value={app.reviewComment} />
              <InfoItem label="最近补正要求" value={app.supplementNote} />
              <InfoItem label="创建时间" value={formatDateTime(app.createdDate)} />
              <InfoItem label="最近更新" value={formatDateTime(app.lastUpdatedStamp)} />
            </div>
          </section>

          <section className="border border-line bg-white p-6 sm:p-7">
            <h2 className="mb-6 text-base font-black tracking-tight text-ink">状态时间线</h2>
            <StatusTimeline logs={app.logs} />
          </section>
        </div>
      </div>
    </div>
  )
}
