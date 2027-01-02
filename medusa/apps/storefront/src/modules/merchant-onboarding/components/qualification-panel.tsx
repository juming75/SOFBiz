"use client"

/**
 * 资质材料面板：展示已登记的资质元数据，并提供「登记资质元数据」小表单。
 * ONB-1 不接收真实文件流，仅记录 fileName/mimeType/fileSize；
 * 文件流上传通道将在 ONB-2 开放。
 */

import { useMemo, useState } from "react"
import { registerQualification } from "../api"
import { formatFileSize, normalizeQualType } from "../domain"
import type { OnbQualification, OnbQualType } from "../types"
import { ErrorList } from "./ui"

const MIME_OPTIONS = [
  { value: "application/pdf", label: "PDF（.pdf）" },
  { value: "image/jpeg", label: "JPEG 图片（.jpg / .jpeg）" },
  { value: "image/png", label: "PNG 图片（.png）" },
]

const MAX_FILE_SIZE = 10 * 1024 * 1024

function inferMime(fileName: string): string {
  const lower = fileName.trim().toLowerCase()
  if (lower.endsWith(".pdf")) return "application/pdf"
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  return ""
}

export function QualificationPanel({
  applicationNo,
  qualTypes,
  initial,
  storeType,
  onChanged,
  onItemsChange,
}: {
  applicationNo: string
  qualTypes: OnbQualType[]
  initial: OnbQualification[]
  storeType?: string
  onChanged?: () => void
  /** 资质列表变化（登记成功）时把最新列表同步给父组件，用于提交前门禁。 */
  onItemsChange?: (items: OnbQualification[]) => void
}) {
  const [items, setItems] = useState<OnbQualification[]>(initial)
  const [qualType, setQualType] = useState("BUSINESS_LICENSE")
  const [fileName, setFileName] = useState("")
  const [mimeType, setMimeType] = useState("application/pdf")
  const [sizeKb, setSizeKb] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)

  const typeName = useMemo(() => {
    const map = new Map(qualTypes.map((item) => [normalizeQualType(item.code), item.name]))
    return (code: string) => map.get(normalizeQualType(code)) ?? code
  }, [qualTypes])

  const hasLicense = items.some((item) => normalizeQualType(item.qualType) === "BUSINESS_LICENSE")
  const hasBrandAuth = items.some((item) => normalizeQualType(item.qualType) === "BRAND_AUTH")
  const needBrandAuth = storeType === "DEALER"

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrors([])
    setNotice(null)

    const localErrors: string[] = []
    if (!qualType) localErrors.push("请选择资质类型")
    if (!fileName.trim()) localErrors.push("请填写文件名（ONB-1 仅登记元数据，无需选择真实文件）")
    const inferred = inferMime(fileName)
    const finalMime = mimeType || inferred
    if (!finalMime) localErrors.push("请选择与文件后缀匹配的文件类型")
    const sizeBytes = sizeKb.trim() ? Math.round(Number(sizeKb) * 1024) : undefined
    if (sizeKb.trim() && (!Number.isFinite(sizeBytes) || (sizeBytes ?? 0) <= 0)) {
      localErrors.push("文件大小需为正数（单位 KB）")
    }
    if (sizeBytes && sizeBytes > MAX_FILE_SIZE) {
      localErrors.push("文件大小不能超过 10MB")
    }
    if (localErrors.length > 0) {
      setErrors(localErrors)
      return
    }

    setSubmitting(true)
    const result = await registerQualification({
      applicationNo,
      qualType,
      fileName: fileName.trim(),
      mimeType: finalMime,
      fileSize: sizeBytes,
    })
    setSubmitting(false)

    if (!result.ok) {
      if (result.code === 42259) {
        setErrors(result.message.split(/[；;]/).map((s) => s.trim()).filter(Boolean))
      } else if (result.code === 40433) {
        setErrors(["申请不存在或无权访问"])
      } else if (result.code === 40311) {
        setErrors(["登录状态已失效，请重新登录后再登记资质"])
      } else {
        setErrors([result.message])
      }
      return
    }

    setItems((current) => {
      const next = [...current, result.data]
      onItemsChange?.(next)
      return next
    })
    setFileName("")
    setSizeKb("")
    setNotice(`已登记「${typeName(result.data.qualType)}」元数据`)
    onChanged?.()
  }

  return (
    <section className="border border-line bg-white p-6 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-black tracking-tight text-ink">资质材料</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate">
            ONB-1 仅登记资质文件的元数据（文件名 / 类型 / 大小），文件流上传将在 ONB-2 开放。
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
          <span
            className={`border px-2.5 py-1 ${
              hasLicense
                ? "border-[#bfe3cd] bg-[#edf9f1] text-[#1d7a43]"
                : "border-[#f0d9a8] bg-[#fdf6e7] text-[#8a5a00]"
            }`}
          >
            营业执照 {hasLicense ? "已登记" : "缺失（提交前必需）"}
          </span>
          {needBrandAuth ? (
            <span
              className={`border px-2.5 py-1 ${
                hasBrandAuth
                  ? "border-[#bfe3cd] bg-[#edf9f1] text-[#1d7a43]"
                  : "border-[#f0d9a8] bg-[#fdf6e7] text-[#8a5a00]"
              }`}
            >
              品牌授权书 {hasBrandAuth ? "已登记" : "经销店必填"}
            </span>
          ) : null}
        </div>
      </div>

      {items.length > 0 ? (
        <ul className="mt-6 divide-y divide-line border border-line">
          {items.map((item, index) => (
            <li key={item.qualificationId ?? `${item.qualType}-${item.fileName}-${index}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5">
              <span className="bg-ink px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
                {typeName(item.qualType)}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{item.fileName}</span>
              <span className="font-mono text-[11px] text-slate">
                {item.mimeType ?? "类型未登记"} · {formatFileSize(item.fileSize)}
              </span>
              {item.reviewNote ? (
                <span className="w-full text-[11px] text-[#8a5a00]">审核备注：{item.reviewNote}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-6 border border-dashed border-line bg-mist/50 px-5 py-6 text-center text-sm text-slate">
          尚未登记任何资质，提交申请前请至少添加一条营业执照元数据。
        </p>
      )}

      <form onSubmit={onSubmit} className="mt-7 grid gap-4 border-t border-line pt-6 sm:grid-cols-2" noValidate>
        <p className="text-sm font-bold text-ink sm:col-span-2">登记资质元数据</p>
        <div>
          <label className="label" htmlFor="onb-qual-type">资质类型 *</label>
          <select
            id="onb-qual-type"
            className="field"
            value={qualType}
            onChange={(event) => setQualType(event.target.value)}
          >
            {qualTypes.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}（{item.code}）
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="onb-qual-file">文件名 *</label>
          <input
            id="onb-qual-file"
            className="field"
            value={fileName}
            maxLength={200}
            placeholder="如：营业执照-上海某某公司.pdf"
            onChange={(event) => {
              const value = event.target.value
              setFileName(value)
              const inferred = inferMime(value)
              if (inferred) setMimeType(inferred)
            }}
          />
        </div>
        <div>
          <label className="label" htmlFor="onb-qual-mime">文件类型 *</label>
          <select
            id="onb-qual-mime"
            className="field"
            value={mimeType}
            onChange={(event) => setMimeType(event.target.value)}
          >
            {MIME_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="onb-qual-size">文件大小（KB，可选，≤ 10240）</label>
          <input
            id="onb-qual-size"
            className="field"
            inputMode="numeric"
            value={sizeKb}
            placeholder="如 820"
            onChange={(event) => setSizeKb(event.target.value.replace(/[^\d.]/g, ""))}
          />
        </div>

        <div className="sm:col-span-2">
          <ErrorList errors={errors} title="资质登记失败" />
          {notice ? (
            <p role="status" className="border border-[#bfe3cd] bg-[#edf9f1] px-4 py-3 text-sm text-[#1d7a43]">
              {notice}
            </p>
          ) : null}
        </div>

        <div className="sm:col-span-2">
          <button type="submit" className="btn-dark" disabled={submitting}>
            {submitting ? "登记中…" : "登记资质元数据"}
          </button>
        </div>
      </form>
    </section>
  )
}
