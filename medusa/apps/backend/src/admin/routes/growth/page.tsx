import { useCallback, useEffect, useState } from "react"
import { defineRouteConfig } from "@medusajs/admin-sdk"
import { DocumentText } from "@medusajs/icons"
import { Container, Heading, Text } from "@medusajs/ui"
import {
  CONTENT_TYPE_LABEL,
  GROWTH_EVENT_LABEL,
  GrowthAdminError,
  RFQ_SOURCE_LABEL,
  RFQ_STATUS_LABEL,
  STATUS_LABEL,
  formatTime,
  growthAdminFetch,
  inputClass,
  type GrowthClipRow,
  type GrowthContentRow,
  type GrowthConversationRow,
  type GrowthListResponse,
  type GrowthMessageRow,
  type GrowthOverview,
  type GrowthRfqRow,
} from "../../components/growth/shared"

type GrowthTab = "overview" | "content" | "rfq" | "clips" | "assistant"

const TABS: Array<{ key: GrowthTab; label: string }> = [
  { key: "overview", label: "增长概览" },
  { key: "content", label: "内容管理" },
  { key: "rfq", label: "询价线索" },
  { key: "clips", label: "直播切片" },
  { key: "assistant", label: "助手会话" },
]

function SectionShell({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-y-4 px-6 py-5">
      <div>
        <Text size="small" weight="plus">{title}</Text>
        <Text size="xsmall" className="text-ui-fg-subtle">{description}</Text>
      </div>
      {children}
    </div>
  )
}

function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null
  return <Text size="small" className="text-ui-fg-error">{message}</Text>
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3">
      <Text size="xsmall" className="text-ui-fg-subtle">{label}</Text>
      <Text size="large" weight="plus">{value}</Text>
    </div>
  )
}

function OverviewSection() {
  const [days, setDays] = useState(7)
  const [data, setData] = useState<GrowthOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const byDayEntries = Object.entries(data?.events.byDay ?? {}).sort(([left], [right]) =>
    left.localeCompare(right)
  )
  const byDayMax = Math.max(1, ...Object.values(data?.events.byDay ?? {}))

  useEffect(() => {
    let cancelled = false
    growthAdminFetch<GrowthOverview>(`/admin/growth/overview?days=${days}`)
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof GrowthAdminError ? caught.message : "概览加载失败")
      })
    return () => {
      cancelled = true
    }
  }, [days])

  return (
    <SectionShell title="增长概览" description="第一方事件、询价线索、内容、助手与切片的窗口内汇总（空数据展示 0，不伪造）。">
      <div className="flex items-center gap-x-2">
        <Text size="xsmall" className="text-ui-fg-subtle">统计窗口</Text>
        <select className={inputClass} value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {[1, 7, 30, 90].map((value) => (
            <option key={value} value={value}>{value} 天</option>
          ))}
        </select>
      </div>
      <ErrorLine message={error} />
      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatCard label="事件总数" value={data.events.total} />
            <StatCard label="询价线索" value={data.rfq.total} />
            <StatCard label="已发布内容" value={`${data.content.published} / ${data.content.total}`} />
            <StatCard label="助手会话" value={data.assistant.conversations} />
            <StatCard label="已发布切片" value={`${data.clips.published} / ${data.clips.total}`} />
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-ui-border-base p-4">
              <Text size="small" weight="plus">事件分布</Text>
              {Object.keys(data.events.byName).length ? (
                <ul className="mt-2 space-y-1">
                  {Object.entries(data.events.byName).map(([name, count]) => (
                    <li key={name} className="flex justify-between text-sm">
                      <span>{GROWTH_EVENT_LABEL[name] ?? name}</span>
                      <span className="font-mono">{count}</span>
                    </li>
                  ))}
                </ul>
              ) : <Text size="xsmall" className="mt-2 text-ui-fg-subtle">窗口内暂无事件。</Text>}
            </div>
            <div className="rounded-lg border border-ui-border-base p-4 md:col-span-2">
              <Text size="small" weight="plus">事件趋势（按日）</Text>
              {byDayEntries.length ? (
                <div className="mt-3 space-y-2">
                  {byDayEntries.map(([day, count]) => (
                    <div key={day} className="flex items-center gap-3 text-xs">
                      <span className="w-24 shrink-0 font-mono text-ui-fg-subtle">{day}</span>
                      <span
                        className="h-2 rounded-sm bg-ui-bg-interactive"
                        style={{ width: `${Math.round((count / byDayMax) * 100)}%` }}
                      />
                      <span className="font-mono">{count}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <Text size="xsmall" className="mt-2 text-ui-fg-subtle">窗口内暂无事件趋势。</Text>
              )}
            </div>
            <div className="rounded-lg border border-ui-border-base p-4">
              <Text size="small" weight="plus">UTM 来源 Top</Text>
              {data.events.topUtmSources.length ? (
                <ul className="mt-2 space-y-1">
                  {data.events.topUtmSources.map((item) => (
                    <li key={item.source} className="flex justify-between text-sm">
                      <span>{item.source}</span>
                      <span className="font-mono">{item.count}</span>
                    </li>
                  ))}
                </ul>
              ) : <Text size="xsmall" className="mt-2 text-ui-fg-subtle">暂无来源数据。</Text>}
            </div>
            <div className="rounded-lg border border-ui-border-base p-4">
              <Text size="small" weight="plus">线索状态</Text>
              <ul className="mt-2 space-y-1">
                {Object.entries(data.rfq.byStatus).map(([status, count]) => (
                  <li key={status} className="flex justify-between text-sm">
                    <span>{RFQ_STATUS_LABEL[status] ?? status}</span>
                    <span className="font-mono">{count}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-ui-border-base p-4">
              <Text size="small" weight="plus">助手健康</Text>
              <Text size="xsmall" className="mt-2 text-ui-fg-subtle">
                会话 {data.assistant.conversations} · 消息 {data.assistant.messages} · 降级 {data.assistant.degraded}
              </Text>
              {data.liveAttribution ? (
                <Text size="xsmall" className="mt-2 text-ui-fg-subtle">
                  直播归因 {data.liveAttribution.total} 条
                </Text>
              ) : null}
            </div>
          </div>
        </>
      ) : <Text size="small" className="text-ui-fg-subtle">加载中…</Text>}
    </SectionShell>
  )
}

interface ContentFormState {
  id: string | null
  slug: string
  type: string
  title: string
  excerpt: string
  body: string
  seo_title: string
  seo_description: string
  keywords: string
  status: string
}

const EMPTY_CONTENT: ContentFormState = {
  id: null, slug: "", type: "GUIDE", title: "", excerpt: "", body: "",
  seo_title: "", seo_description: "", keywords: "", status: "DRAFT",
}

function ContentSection() {
  const [rows, setRows] = useState<GrowthContentRow[]>([])
  const [status, setStatus] = useState("")
  const [type, setType] = useState("")
  const [form, setForm] = useState<ContentFormState>(EMPTY_CONTENT)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(() => {
    const params = new URLSearchParams()
    if (status) params.set("status", status)
    if (type) params.set("type", type)
    growthAdminFetch<GrowthListResponse<GrowthContentRow>>(`/admin/growth/content?${params.toString()}`)
      .then((result) => setRows(result.items))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "内容列表加载失败"))
  }, [status, type])

  useEffect(() => { load() }, [load])

  const submit = async () => {
    setError(null)
    setNotice(null)
    const payload = {
      slug: form.slug,
      type: form.type,
      title: form.title,
      excerpt: form.excerpt || undefined,
      body: form.body,
      seo_title: form.seo_title || undefined,
      seo_description: form.seo_description || undefined,
      keywords: form.keywords ? form.keywords.split(",").map((item) => item.trim()).filter(Boolean) : undefined,
      status: form.status,
    }
    try {
      if (form.id) {
        await growthAdminFetch(`/admin/growth/content/${form.id}`, { method: "PUT", body: JSON.stringify(payload) })
        setNotice("内容已更新")
      } else {
        await growthAdminFetch("/admin/growth/content", { method: "POST", body: JSON.stringify(payload) })
        setNotice("内容已创建")
      }
      setForm(EMPTY_CONTENT)
      load()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "保存失败")
    }
  }

  const action = async (id: string, suffix: "publish" | "unpublish" | "", method: "POST" | "DELETE") => {
    setError(null)
    try {
      const path = `/admin/growth/content/${id}${suffix ? `/${suffix}` : ""}`
      await growthAdminFetch(path, { method })
      load()
      setNotice(suffix === "publish" ? "已发布" : suffix === "unpublish" ? "已下架" : "已删除")
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "操作失败")
    }
  }

  return (
    <SectionShell title="内容管理" description="指南 / 案例 / FAQ 的创建、编辑、发布与下架；正文按受控 Markdown 子集渲染。">
      <div className="flex flex-wrap items-center gap-2">
        <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">全部状态</option>
          <option value="DRAFT">草稿</option>
          <option value="PUBLISHED">已发布</option>
        </select>
        <select className={inputClass} value={type} onChange={(event) => setType(event.target.value)}>
          <option value="">全部类型</option>
          <option value="GUIDE">指南</option>
          <option value="CASE">案例</option>
          <option value="FAQ">常见问题</option>
        </select>
      </div>

      <ErrorLine message={error} />
      {notice ? <Text size="small" className="text-ui-fg-subtle">{notice}</Text> : null}

      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
        <table className="w-full text-left text-sm">
          <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
            <tr>
              <th className="px-3 py-2">标题</th>
              <th className="px-3 py-2">类型</th>
              <th className="px-3 py-2">状态</th>
              <th className="px-3 py-2">更新时间</th>
              <th className="px-3 py-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-ui-border-base">
                <td className="px-3 py-2">
                  <div className="font-medium">{row.title}</div>
                  <div className="font-mono text-xs text-ui-fg-subtle">{row.slug}</div>
                </td>
                <td className="px-3 py-2">{CONTENT_TYPE_LABEL[row.type] ?? row.type}</td>
                <td className="px-3 py-2">{STATUS_LABEL[row.status] ?? row.status}</td>
                <td className="px-3 py-2 text-xs">{formatTime(row.updated_at)}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      className="rounded border border-ui-border-base px-2 py-0.5 text-xs"
                      onClick={() => setForm({
                        id: row.id, slug: row.slug, type: row.type, title: row.title,
                        excerpt: row.excerpt ?? "", body: row.body ?? "",
                        seo_title: row.seo_title ?? "", seo_description: row.seo_description ?? "",
                        keywords: (row.keywords ?? []).join(","), status: row.status,
                      })}
                    >
                      编辑
                    </button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "publish", "POST")}>发布</button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "unpublish", "POST")}>下架</button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "", "DELETE")}>删除</button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={5}>暂无内容</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-ui-border-base p-4">
        <Text size="small" weight="plus">{form.id ? `编辑内容 ${form.slug}` : "新建内容"}</Text>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-xs">slug
            <input className={inputClass} value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} />
          </label>
          <label className="text-xs">类型
            <select className={inputClass} value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
              <option value="GUIDE">指南</option>
              <option value="CASE">案例</option>
              <option value="FAQ">常见问题</option>
            </select>
          </label>
          <label className="text-xs md:col-span-2">标题
            <input className={inputClass} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </label>
          <label className="text-xs md:col-span-2">摘要
            <input className={inputClass} value={form.excerpt} onChange={(event) => setForm({ ...form, excerpt: event.target.value })} />
          </label>
          <label className="text-xs md:col-span-2">正文（Markdown 子集）
            <textarea className={`${inputClass} min-h-[160px]`} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />
          </label>
          <label className="text-xs">SEO 标题
            <input className={inputClass} value={form.seo_title} onChange={(event) => setForm({ ...form, seo_title: event.target.value })} />
          </label>
          <label className="text-xs">SEO 描述
            <input className={inputClass} value={form.seo_description} onChange={(event) => setForm({ ...form, seo_description: event.target.value })} />
          </label>
          <label className="text-xs">关键词（逗号分隔）
            <input className={inputClass} value={form.keywords} onChange={(event) => setForm({ ...form, keywords: event.target.value })} />
          </label>
          <label className="text-xs">状态
            <select className={inputClass} value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
              <option value="DRAFT">草稿</option>
              <option value="PUBLISHED">已发布</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color" onClick={submit}>
            {form.id ? "保存修改" : "创建内容"}
          </button>
          {form.id ? (
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => setForm(EMPTY_CONTENT)}>取消编辑</button>
          ) : null}
        </div>
      </div>
    </SectionShell>
  )
}

function RfqSection() {
  const [rows, setRows] = useState<GrowthRfqRow[]>([])
  const [status, setStatus] = useState("")
  const [detail, setDetail] = useState<GrowthRfqRow | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    const params = new URLSearchParams()
    if (status) params.set("status", status)
    growthAdminFetch<GrowthListResponse<GrowthRfqRow>>(`/admin/growth/rfq?${params.toString()}`)
      .then((result) => setRows(result.items))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "线索列表加载失败"))
  }, [status])

  useEffect(() => { load() }, [load])

  const openDetail = async (id: string) => {
    setError(null)
    try {
      const result = await growthAdminFetch<{ rfq: GrowthRfqRow }>(`/admin/growth/rfq/${id}`)
      setDetail(result.rfq)
      setNote("")
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "详情加载失败")
    }
  }

  const patch = async (nextStatus?: string) => {
    if (!detail) return
    setError(null)
    try {
      const result = await growthAdminFetch<{ rfq: GrowthRfqRow }>(`/admin/growth/rfq/${detail.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus, note: note.trim() || undefined }),
      })
      setDetail(result.rfq)
      setNote("")
      load()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "更新失败")
    }
  }

  return (
    <SectionShell title="询价线索" description="列表联系方式默认脱敏；状态机 NEW → CONTACTED → QUALIFIED → CLOSED。">
      <div className="flex items-center gap-2">
        <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">全部状态</option>
          {Object.entries(RFQ_STATUS_LABEL).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </div>
      <ErrorLine message={error} />

      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
        <table className="w-full text-left text-sm">
          <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
            <tr>
              <th className="px-3 py-2">受理编号</th>
              <th className="px-3 py-2">联系人</th>
              <th className="px-3 py-2">联系方式</th>
              <th className="px-3 py-2">来源</th>
              <th className="px-3 py-2">状态</th>
              <th className="px-3 py-2">提交时间</th>
              <th className="px-3 py-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-ui-border-base">
                <td className="px-3 py-2 font-mono text-xs">{row.reference}</td>
                <td className="px-3 py-2">{row.name}{row.company ? ` · ${row.company}` : ""}</td>
                <td className="px-3 py-2 text-xs">{row.phone ?? row.email ?? "-"}</td>
                <td className="px-3 py-2 text-xs">{RFQ_SOURCE_LABEL[row.source] ?? row.source}</td>
                <td className="px-3 py-2 text-xs">{RFQ_STATUS_LABEL[row.status] ?? row.status}</td>
                <td className="px-3 py-2 text-xs">{formatTime(row.created_at)}</td>
                <td className="px-3 py-2">
                  <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => openDetail(row.id)}>详情</button>
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={7}>暂无线索</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {detail ? (
        <div className="rounded-lg border border-ui-border-base p-4">
          <div className="flex items-center justify-between">
            <Text size="small" weight="plus">线索 {detail.reference}</Text>
            <button type="button" className="text-xs text-ui-fg-subtle" onClick={() => setDetail(null)}>关闭</button>
          </div>
          <div className="mt-2 grid gap-2 text-sm md:grid-cols-2">
            <p>联系人：{detail.name}</p>
            <p>公司：{detail.company ?? "-"}</p>
            <p>手机：{detail.phone ?? "-"}</p>
            <p>邮箱：{detail.email ?? "-"}</p>
            <p>来源：{RFQ_SOURCE_LABEL[detail.source] ?? detail.source}{detail.source_ref ? `（${detail.source_ref}）` : ""}</p>
            <p>同意记录：{detail.consent ? "已同意" : "未同意"}</p>
            <p>期望交期：{detail.delivery_date ?? "-"}</p>
            <p>状态：{RFQ_STATUS_LABEL[detail.status] ?? detail.status}</p>
          </div>
          <p className="mt-3 whitespace-pre-line rounded bg-ui-bg-subtle px-3 py-2 text-sm">{detail.message}</p>
          {detail.notes?.length ? (
            <ul className="mt-3 space-y-1 text-xs text-ui-fg-subtle">
              {detail.notes.map((noteItem, index) => (
                <li key={index}>{formatTime(noteItem.at)} · {noteItem.by}：{noteItem.text}</li>
              ))}
            </ul>
          ) : null}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="flex-1 text-xs">跟进备注
              <input className={inputClass} value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => patch("CONTACTED")}>标记已联系</button>
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => patch("QUALIFIED")}>确认意向</button>
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => patch("CLOSED")}>关闭线索</button>
            <button type="button" className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color" onClick={() => patch()}>仅保存备注</button>
          </div>
        </div>
      ) : null}
    </SectionShell>
  )
}

interface ClipFormState {
  id: string | null
  liveSessionId: string
  title: string
  caption: string
  hashtags: string
  startSec: string
  endSec: string
  recordingUrl: string
  coverUrl: string
  platforms: string
  productIds: string
}

const EMPTY_CLIP: ClipFormState = {
  id: null, liveSessionId: "", title: "", caption: "", hashtags: "",
  startSec: "0", endSec: "60", recordingUrl: "", coverUrl: "", platforms: "", productIds: "",
}

function ClipsSection() {
  const [rows, setRows] = useState<GrowthClipRow[]>([])
  const [status, setStatus] = useState("")
  const [form, setForm] = useState<ClipFormState>(EMPTY_CLIP)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(() => {
    const params = new URLSearchParams()
    if (status) params.set("status", status)
    growthAdminFetch<GrowthListResponse<GrowthClipRow>>(`/admin/growth/clips?${params.toString()}`)
      .then((result) => setRows(result.items))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "切片列表加载失败"))
  }, [status])

  useEffect(() => { load() }, [load])

  const submit = async () => {
    setError(null)
    setNotice(null)
    const payload = {
      live_session_id: form.liveSessionId,
      title: form.title,
      caption: form.caption || undefined,
      hashtags: form.hashtags ? form.hashtags.split(",").map((item) => item.trim()).filter(Boolean) : undefined,
      start_sec: Number(form.startSec),
      end_sec: Number(form.endSec),
      recording_url: form.recordingUrl,
      cover_url: form.coverUrl || undefined,
      platforms: form.platforms ? form.platforms.split(",").map((item) => item.trim()).filter(Boolean) : undefined,
      product_ids: form.productIds ? form.productIds.split(",").map((item) => item.trim()).filter(Boolean) : undefined,
    }
    try {
      if (form.id) {
        await growthAdminFetch(`/admin/growth/clips/${form.id}`, { method: "PUT", body: JSON.stringify(payload) })
        setNotice("切片已更新")
      } else {
        await growthAdminFetch("/admin/growth/clips", { method: "POST", body: JSON.stringify(payload) })
        setNotice("切片已创建")
      }
      setForm(EMPTY_CLIP)
      load()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "保存失败")
    }
  }

  const action = async (id: string, suffix: "publish" | "unpublish" | "", method: "POST" | "DELETE") => {
    setError(null)
    try {
      await growthAdminFetch(`/admin/growth/clips/${id}${suffix ? `/${suffix}` : ""}`, { method })
      load()
      setNotice(suffix === "publish" ? "已发布" : suffix === "unpublish" ? "已下架" : "已删除")
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "操作失败")
    }
  }

  return (
    <SectionShell title="直播切片" description="从直播场次与回放创建切片，校验区间/URL；公开页只展示已发布切片。">
      <div className="flex items-center gap-2">
        <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">全部状态</option>
          <option value="DRAFT">草稿</option>
          <option value="PUBLISHED">已发布</option>
        </select>
      </div>
      <ErrorLine message={error} />
      {notice ? <Text size="small" className="text-ui-fg-subtle">{notice}</Text> : null}

      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
        <table className="w-full text-left text-sm">
          <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
            <tr>
              <th className="px-3 py-2">标题</th>
              <th className="px-3 py-2">场次</th>
              <th className="px-3 py-2">区间（秒）</th>
              <th className="px-3 py-2">状态</th>
              <th className="px-3 py-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-ui-border-base">
                <td className="px-3 py-2">{row.title}</td>
                <td className="px-3 py-2 font-mono text-xs">{row.live_session_id}</td>
                <td className="px-3 py-2 text-xs">{row.start_sec} - {row.end_sec}</td>
                <td className="px-3 py-2 text-xs">{STATUS_LABEL[row.status] ?? row.status}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      className="rounded border border-ui-border-base px-2 py-0.5 text-xs"
                      onClick={() => setForm({
                        id: row.id, liveSessionId: row.live_session_id, title: row.title,
                        caption: row.caption ?? "", hashtags: (row.hashtags ?? []).join(","),
                        startSec: String(row.start_sec), endSec: String(row.end_sec),
                        recordingUrl: row.recording_url, coverUrl: row.cover_url ?? "",
                        platforms: (row.platforms ?? []).join(","), productIds: (row.product_ids ?? []).join(","),
                      })}
                    >
                      编辑
                    </button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "publish", "POST")}>发布</button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "unpublish", "POST")}>下架</button>
                    <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => action(row.id, "", "DELETE")}>删除</button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={5}>暂无切片</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-ui-border-base p-4">
        <Text size="small" weight="plus">{form.id ? "编辑切片" : "新建切片"}</Text>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-xs">直播场次 ID
            <input className={inputClass} value={form.liveSessionId} onChange={(event) => setForm({ ...form, liveSessionId: event.target.value })} />
          </label>
          <label className="text-xs">标题
            <input className={inputClass} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
          </label>
          <label className="text-xs">开始秒
            <input className={inputClass} value={form.startSec} onChange={(event) => setForm({ ...form, startSec: event.target.value })} />
          </label>
          <label className="text-xs">结束秒
            <input className={inputClass} value={form.endSec} onChange={(event) => setForm({ ...form, endSec: event.target.value })} />
          </label>
          <label className="text-xs md:col-span-2">回放地址（http(s):// 或 / 站内路径）
            <input className={inputClass} value={form.recordingUrl} onChange={(event) => setForm({ ...form, recordingUrl: event.target.value })} />
          </label>
          <label className="text-xs">封面地址
            <input className={inputClass} value={form.coverUrl} onChange={(event) => setForm({ ...form, coverUrl: event.target.value })} />
          </label>
          <label className="text-xs">话题（逗号分隔）
            <input className={inputClass} value={form.hashtags} onChange={(event) => setForm({ ...form, hashtags: event.target.value })} />
          </label>
          <label className="text-xs">平台（douyin,shipinhao…）
            <input className={inputClass} value={form.platforms} onChange={(event) => setForm({ ...form, platforms: event.target.value })} />
          </label>
          <label className="text-xs">关联商品 ID（逗号分隔）
            <input className={inputClass} value={form.productIds} onChange={(event) => setForm({ ...form, productIds: event.target.value })} />
          </label>
          <label className="text-xs md:col-span-2">文案
            <textarea className={`${inputClass} min-h-[80px]`} value={form.caption} onChange={(event) => setForm({ ...form, caption: event.target.value })} />
          </label>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color" onClick={submit}>
            {form.id ? "保存修改" : "创建切片"}
          </button>
          {form.id ? (
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => setForm(EMPTY_CLIP)}>取消编辑</button>
          ) : null}
        </div>
      </div>
    </SectionShell>
  )
}

function AssistantSection() {
  const [rows, setRows] = useState<GrowthConversationRow[]>([])
  const [detail, setDetail] = useState<{ conversation: GrowthConversationRow; messages: GrowthMessageRow[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    growthAdminFetch<GrowthListResponse<GrowthConversationRow>>("/admin/growth/assistant/conversations")
      .then((result) => setRows(result.items))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "会话列表加载失败"))
  }, [])

  const open = async (id: string) => {
    setError(null)
    try {
      const result = await growthAdminFetch<{ conversation: GrowthConversationRow; messages: GrowthMessageRow[] }>(
        `/admin/growth/assistant/conversations/${id}`
      )
      setDetail(result)
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "会话详情加载失败")
    }
  }

  return (
    <SectionShell title="助手会话" description="查看会话 provider / 降级状态与脱敏消息；不展示任何密钥或内部配置。">
      <ErrorLine message={error} />
      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
        <table className="w-full text-left text-sm">
          <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
            <tr>
              <th className="px-3 py-2">会话</th>
              <th className="px-3 py-2">访客</th>
              <th className="px-3 py-2">provider</th>
              <th className="px-3 py-2">消息数</th>
              <th className="px-3 py-2">最后消息</th>
              <th className="px-3 py-2">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-ui-border-base">
                <td className="px-3 py-2 font-mono text-xs">{row.id}</td>
                <td className="px-3 py-2 font-mono text-xs">{row.visitor_id}</td>
                <td className="px-3 py-2 text-xs">{row.provider ?? "-"}{row.degraded ? "（降级）" : ""}</td>
                <td className="px-3 py-2 text-xs">{row.message_count ?? 0}</td>
                <td className="px-3 py-2 text-xs">{formatTime(row.last_message_at)}</td>
                <td className="px-3 py-2">
                  <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => open(row.id)}>查看</button>
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr><td className="px-3 py-6 text-center text-ui-fg-subtle" colSpan={6}>暂无会话</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {detail ? (
        <div className="rounded-lg border border-ui-border-base p-4">
          <div className="flex items-center justify-between">
            <Text size="small" weight="plus">会话 {detail.conversation.id}</Text>
            <button type="button" className="text-xs text-ui-fg-subtle" onClick={() => setDetail(null)}>关闭</button>
          </div>
          <div className="mt-3 space-y-2">
            {detail.messages.map((message) => (
              <div key={message.id} className="rounded bg-ui-bg-subtle px-3 py-2 text-sm">
                <div className="flex justify-between text-xs text-ui-fg-subtle">
                  <span>{message.role}{message.provider ? ` · ${message.provider}` : ""}</span>
                  <span>{formatTime(message.created_at)}</span>
                </div>
                <p className="mt-1 whitespace-pre-line">{message.content}</p>
                {message.ai_label ? <p className="mt-1 text-[11px] text-ui-fg-subtle">{message.ai_label}</p> : null}
              </div>
            ))}
            {!detail.messages.length ? <Text size="small" className="text-ui-fg-subtle">暂无消息。</Text> : null}
          </div>
        </div>
      ) : null}
    </SectionShell>
  )
}

const GrowthConsolePage = () => {
  const [activeTab, setActiveTab] = useState<GrowthTab>("overview")

  return (
    <div className="flex flex-col gap-y-4 py-4">
      <Container className="divide-y p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div>
            <Heading level="h1">增长运营台</Heading>
            <Text size="small" className="text-ui-fg-subtle">
              独立站内容、询价线索、AI 助手、直播切片与第一方事件（Medusa growth 模块）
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

        {activeTab === "overview" && <OverviewSection />}
        {activeTab === "content" && <ContentSection />}
        {activeTab === "rfq" && <RfqSection />}
        {activeTab === "clips" && <ClipsSection />}
        {activeTab === "assistant" && <AssistantSection />}
      </Container>
    </div>
  )
}

export const config = defineRouteConfig({
  label: "增长运营台",
  icon: DocumentText,
})

export default GrowthConsolePage
