import { Fragment, useCallback, useEffect, useState } from "react"
import { Badge, Button, Heading, Text, toast } from "@medusajs/ui"
import {
  adminFetch,
  CUE_STATUS_LABEL,
  CUE_TYPE_LABEL,
  inputClass,
  LiveCue,
  optionalNumber,
  optionalText,
} from "./shared"

interface CueDraft {
  cueType: string
  cueText: string
  productId: string
  productPromoId: string
  triggerOffsetSec: string
  durationSec: string
  cueStatusId: string
}

const CUE_TYPES = ["TALK", "PRODUCT_CARD", "COUPON"]
const CUE_STATUSES = ["CUE_DRAFT", "CUE_READY", "CUE_PLAYED", "CUE_SKIPPED"]

function emptyDraft(): CueDraft {
  return {
    cueType: "TALK",
    cueText: "",
    productId: "",
    productPromoId: "",
    triggerOffsetSec: "",
    durationSec: "",
    cueStatusId: "CUE_DRAFT",
  }
}

function draftFromCue(cue: LiveCue): CueDraft {
  return {
    cueType: cue.cueType ?? "TALK",
    cueText: cue.cueText ?? "",
    productId: cue.productId ?? "",
    productPromoId: cue.productPromoId ?? "",
    triggerOffsetSec: cue.triggerOffsetSec != null ? String(cue.triggerOffsetSec) : "",
    durationSec: cue.durationSec != null ? String(cue.durationSec) : "",
    cueStatusId: cue.cueStatusId ?? "CUE_DRAFT",
  }
}

function buildPayload(draft: CueDraft, forUpdate: boolean): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    cueType: draft.cueType,
    cueStatusId: draft.cueStatusId,
  }
  const cueText = optionalText(draft.cueText)
  if (cueText !== undefined) payload.cueText = cueText
  else if (forUpdate) payload.cueText = ""
  const productId = optionalText(draft.productId)
  if (productId !== undefined) payload.productId = productId
  else if (forUpdate) payload.productId = ""
  const promo = optionalText(draft.productPromoId)
  if (promo !== undefined) payload.productPromoId = promo
  else if (forUpdate) payload.productPromoId = ""
  const offset = optionalNumber(draft.triggerOffsetSec)
  if (offset !== undefined) payload.triggerOffsetSec = Math.trunc(offset)
  const duration = optionalNumber(draft.durationSec)
  if (duration !== undefined) payload.durationSec = Math.trunc(duration)
  return payload
}

function cueBadge(status?: string | null) {
  if (status === "CUE_PLAYED") return <Badge size="2xsmall" color="green">已播</Badge>
  if (status === "CUE_READY") return <Badge size="2xsmall" color="blue">就绪</Badge>
  if (status === "CUE_SKIPPED") return <Badge size="2xsmall" color="grey">跳过</Badge>
  return <Badge size="2xsmall" color="orange">{CUE_STATUS_LABEL[status ?? ""] ?? status ?? "草稿"}</Badge>
}

function CueFields({
  draft,
  onChange,
}: {
  draft: CueDraft
  onChange: (next: CueDraft) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        类型
        <select
          className={inputClass}
          value={draft.cueType}
          onChange={(e) => onChange({ ...draft, cueType: e.target.value })}
        >
          {CUE_TYPES.map((type) => (
            <option key={type} value={type}>
              {CUE_TYPE_LABEL[type] ?? type}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        状态
        <select
          className={inputClass}
          value={draft.cueStatusId}
          onChange={(e) => onChange({ ...draft, cueStatusId: e.target.value })}
        >
          {CUE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {CUE_STATUS_LABEL[status] ?? status}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle md:col-span-2">
        话术 / 字幕文本
        <textarea
          className={`${inputClass} min-h-[64px]`}
          rows={2}
          value={draft.cueText}
          placeholder="讲解话术（机器人播报与字幕），须避免极限词"
          onChange={(e) => onChange({ ...draft, cueText: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        关联商品 productId（推商品卡时必填）
        <input
          className={inputClass}
          value={draft.productId}
          placeholder="CTN-001"
          onChange={(e) => onChange({ ...draft, productId: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        关联促销 productPromoId（发券时使用）
        <input
          className={inputClass}
          value={draft.productPromoId}
          placeholder="PROMO-xxx"
          onChange={(e) => onChange({ ...draft, productPromoId: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        开播后触发偏移（秒）
        <input
          className={inputClass}
          inputMode="numeric"
          value={draft.triggerOffsetSec}
          placeholder="留空按顺序触发"
          onChange={(e) => onChange({ ...draft, triggerOffsetSec: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
        预计讲解时长（秒）
        <input
          className={inputClass}
          inputMode="numeric"
          value={draft.durationSec}
          placeholder="60"
          onChange={(e) => onChange({ ...draft, durationSec: e.target.value })}
        />
      </label>
    </div>
  )
}

const CuesSection = ({ sessionId }: { sessionId: string }) => {
  const [cues, setCues] = useState<LiveCue[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [newDraft, setNewDraft] = useState<CueDraft>(emptyDraft())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<CueDraft>(emptyDraft())
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminFetch<{ items: LiveCue[] }>(
        `/admin/live/sessions/${encodeURIComponent(sessionId)}/cues`
      )
      setCues(data.items ?? [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "加载讲解脚本失败")
    } finally {
      setLoading(false)
    }
  }, [sessionId])

  useEffect(() => {
    void load()
  }, [load])

  async function handleAdd() {
    if (newDraft.cueType === "PRODUCT_CARD" && !optionalText(newDraft.productId)) {
      toast.error("推商品卡 cue 必须填写关联商品 productId")
      return
    }
    if (newDraft.cueType === "COUPON" && !optionalText(newDraft.cueText) && !optionalText(newDraft.productPromoId)) {
      toast.error("发券 cue 至少填写话术或 productPromoId")
      return
    }
    setBusyKey("add")
    try {
      await adminFetch(`/admin/live/sessions/${encodeURIComponent(sessionId)}/cues`, {
        method: "POST",
        body: JSON.stringify(buildPayload(newDraft, false)),
      })
      toast.success("已新增讲解 cue")
      setNewDraft(emptyDraft())
      setShowAdd(false)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "新增 cue 失败")
    } finally {
      setBusyKey(null)
    }
  }

  function startEdit(cue: LiveCue) {
    setEditingId(cue.scriptCueId)
    setEditDraft(draftFromCue(cue))
  }

  async function handleSaveEdit(scriptCueId: string) {
    if (editDraft.cueType === "PRODUCT_CARD" && !optionalText(editDraft.productId)) {
      toast.error("推商品卡 cue 必须填写关联商品 productId")
      return
    }
    setBusyKey(`save:${scriptCueId}`)
    try {
      await adminFetch(`/admin/live/cues/${encodeURIComponent(scriptCueId)}?sessionId=${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        body: JSON.stringify(buildPayload(editDraft, true)),
      })
      toast.success("cue 已保存")
      setEditingId(null)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存 cue 失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleDelete(cue: LiveCue) {
    const confirmed = window.confirm(`确认删除第 ${cue.cueSeq ?? "-"} 条 cue（${CUE_TYPE_LABEL[cue.cueType] ?? cue.cueType}）？`)
    if (!confirmed) return
    setBusyKey(`delete:${cue.scriptCueId}`)
    try {
      await adminFetch(`/admin/live/cues/${encodeURIComponent(cue.scriptCueId)}?sessionId=${encodeURIComponent(sessionId)}`, { method: "DELETE" })
      toast.success("cue 已删除")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "删除 cue 失败")
    } finally {
      setBusyKey(null)
    }
  }

  async function handleRun(cue: LiveCue) {
    const force = cue.cueStatusId === "CUE_PLAYED"
    if (force && !window.confirm(`第 ${cue.cueSeq ?? "-"} 条 cue 已播过，确认强制重播？`)) return
    setBusyKey(`run:${cue.scriptCueId}`)
    try {
      const data = await adminFetch<{ result: Record<string, unknown> }>(
        `/admin/live/sessions/${encodeURIComponent(sessionId)}/cues/${encodeURIComponent(cue.scriptCueId)}/run`,
        { method: "POST", body: JSON.stringify(force ? { force: "Y" } : {}) }
      )
      const alreadyPlayed = data.result?.alreadyPlayed === true
      toast.success(alreadyPlayed ? "该 cue 已播过（未强制重播）" : "已触发 cue 讲解（机器人消息/商品置顶/发券）")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "执行 cue 失败")
    } finally {
      setBusyKey(null)
    }
  }

  /**
   * 相邻交换后按 1..n 重排；因 (liveSessionId, cueSeq) 有唯一索引，
   * 先把需要改序号的 cue 挪到临时号段，再写最终序号，避免中途冲突。
   */
  async function handleMove(index: number, dir: -1 | 1) {
    const target = index + dir
    if (target < 0 || target >= cues.length) return
    const reordered = cues.slice()
    const tmp = reordered[index]
    reordered[index] = reordered[target]
    reordered[target] = tmp
    const changed: Array<{ scriptCueId: string; seq: number }> = []
    reordered.forEach((cue, idx) => {
      const nextSeq = idx + 1
      if (Number(cue.cueSeq ?? -1) !== nextSeq) changed.push({ scriptCueId: cue.scriptCueId, seq: nextSeq })
    })
    if (changed.length === 0) return
    setBusyKey("move")
    try {
      const tempBase = 100000
      for (let i = 0; i < changed.length; i += 1) {
        await adminFetch(`/admin/live/cues/${encodeURIComponent(changed[i].scriptCueId)}?sessionId=${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          body: JSON.stringify({ cueSeq: tempBase + i }),
        })
      }
      for (const item of changed) {
        await adminFetch(`/admin/live/cues/${encodeURIComponent(item.scriptCueId)}?sessionId=${encodeURIComponent(sessionId)}`, {
          method: "PATCH",
          body: JSON.stringify({ cueSeq: item.seq }),
        })
      }
      toast.success("顺序已调整")
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "调整顺序失败")
      await load()
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="divide-y">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <Heading level="h2">讲解脚本 cue 编排</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            按 cueSeq 顺序播放；可新增/编辑/排序/删除，也可手动触发讲解（TALK 发机器人消息、PRODUCT_CARD 置顶小黄车、COUPON 发券）
          </Text>
        </div>
        <div className="flex gap-x-2">
          <Button size="small" variant="secondary" onClick={() => void load()} disabled={loading}>
            刷新
          </Button>
          <Button size="small" onClick={() => setShowAdd((v) => !v)}>
            {showAdd ? "收起" : "新增 cue"}
          </Button>
        </div>
      </div>

      {showAdd && (
        <div className="space-y-3 bg-ui-bg-subtle px-6 py-4">
          <CueFields draft={newDraft} onChange={setNewDraft} />
          <div className="flex justify-end gap-x-2">
            <Button
              size="small"
              variant="transparent"
              onClick={() => {
                setShowAdd(false)
                setNewDraft(emptyDraft())
              }}
            >
              取消
            </Button>
            <Button size="small" isLoading={busyKey === "add"} onClick={() => void handleAdd()}>
              保存新 cue
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">加载讲解脚本…</Text>
      ) : cues.length === 0 ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">本场暂无讲解 cue，点击「新增 cue」开始编排。</Text>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-ui-border-base text-ui-fg-subtle">
              <tr>
                <th className="px-6 py-2 text-left font-medium">顺序</th>
                <th className="px-4 py-2 text-left font-medium">类型</th>
                <th className="px-4 py-2 text-left font-medium">话术 / 关联</th>
                <th className="px-4 py-2 text-left font-medium">状态</th>
                <th className="px-4 py-2 text-left font-medium">时长 / 偏移</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {cues.map((cue, index) => (
                <Fragment key={cue.scriptCueId}>
                  <tr>
                    <td className="px-6 py-3 font-mono text-xs">{cue.cueSeq ?? "-"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {CUE_TYPE_LABEL[cue.cueType] ?? cue.cueType}
                    </td>
                    <td className="max-w-[360px] px-4 py-3">
                      <div className="line-clamp-2">{cue.cueText || "-"}</div>
                      <div className="text-xs text-ui-fg-subtle">
                        {cue.productId ? `商品 ${cue.productId}` : ""}
                        {cue.productPromoId ? ` 促销 ${cue.productPromoId}` : ""}
                        {!cue.productId && !cue.productPromoId ? cue.scriptCueId : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{cueBadge(cue.cueStatusId)}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-xs text-ui-fg-subtle">
                      {cue.durationSec ?? "-"}s / {cue.triggerOffsetSec != null ? `${cue.triggerOffsetSec}s` : "顺序"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-x-1">
                        <Button
                          size="small"
                          variant="transparent"
                          disabled={index === 0 || busyKey === "move"}
                          onClick={() => void handleMove(index, -1)}
                        >
                          上移
                        </Button>
                        <Button
                          size="small"
                          variant="transparent"
                          disabled={index === cues.length - 1 || busyKey === "move"}
                          onClick={() => void handleMove(index, 1)}
                        >
                          下移
                        </Button>
                        <Button
                          size="small"
                          variant="secondary"
                          isLoading={busyKey === `run:${cue.scriptCueId}`}
                          onClick={() => void handleRun(cue)}
                        >
                          运行
                        </Button>
                        <Button
                          size="small"
                          variant="transparent"
                          onClick={() => (editingId === cue.scriptCueId ? setEditingId(null) : startEdit(cue))}
                        >
                          {editingId === cue.scriptCueId ? "取消" : "编辑"}
                        </Button>
                        <Button
                          size="small"
                          variant="transparent"
                          isLoading={busyKey === `delete:${cue.scriptCueId}`}
                          onClick={() => void handleDelete(cue)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                  {editingId === cue.scriptCueId && (
                    <tr className="bg-ui-bg-subtle">
                      <td colSpan={6} className="space-y-3 px-6 py-4">
                        <CueFields draft={editDraft} onChange={setEditDraft} />
                        <div className="flex justify-end gap-x-2">
                          <Button size="small" variant="transparent" onClick={() => setEditingId(null)}>
                            取消
                          </Button>
                          <Button
                            size="small"
                            isLoading={busyKey === `save:${cue.scriptCueId}`}
                            onClick={() => void handleSaveEdit(cue.scriptCueId)}
                          >
                            保存修改
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default CuesSection
