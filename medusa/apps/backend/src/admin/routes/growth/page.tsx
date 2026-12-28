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
  type SellerHealthReport,
} from "../../components/growth/shared"

type GrowthTab = "overview" | "metrics" | "profit" | "stocking" | "compliance" | "health" | "content" | "rfq" | "clips" | "assistant"

const TABS: Array<{ key: GrowthTab; label: string }> = [
  { key: "overview", label: "增长概览" },
  { key: "metrics", label: "决策指标" },
  { key: "profit", label: "利润与成本" },
  { key: "stocking", label: "海外仓备货" },
  { key: "compliance", label: "合规知识库" },
  { key: "health", label: "卖家健康" },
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
  const [scopeId, setScopeId] = useState("default")
  const [data, setData] = useState<GrowthOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const byDayEntries = Object.entries(data?.events.byDay ?? {}).sort(([left], [right]) =>
    left.localeCompare(right)
  )
  const byDayMax = Math.max(1, ...Object.values(data?.events.byDay ?? {}))

  useEffect(() => {
    let cancelled = false
    growthAdminFetch<GrowthOverview>(
      `/admin/growth/overview?days=${days}&scope_id=${encodeURIComponent(scopeId)}`
    )
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof GrowthAdminError ? caught.message : "概览加载失败")
      })
    return () => {
      cancelled = true
    }
  }, [days, scopeId])

  return (
    <SectionShell title="增长概览" description="第一方事件、询价线索、内容、助手与切片的窗口内汇总（空数据展示 0，不伪造）。">
      <div className="flex items-center gap-x-2">
        <Text size="xsmall" className="text-ui-fg-subtle">统计窗口</Text>
        <select className={inputClass} value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {[1, 7, 30, 90].map((value) => (
            <option key={value} value={value}>{value} 天</option>
          ))}
        </select>
        <Text size="xsmall" className="text-ui-fg-subtle">scope_id</Text>
        <input
          className={inputClass}
          value={scopeId}
          onChange={(event) => setScopeId(event.target.value.trim())}
          placeholder="default"
          aria-label="概览 scope_id"
        />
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
  const [scopeId, setScopeId] = useState("default")
  const [detail, setDetail] = useState<GrowthRfqRow | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    const params = new URLSearchParams({ scope_id: scopeId })
    if (status) params.set("status", status)
    growthAdminFetch<GrowthListResponse<GrowthRfqRow>>(`/admin/growth/rfq?${params.toString()}`)
      .then((result) => setRows(result.items))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "线索列表加载失败"))
  }, [status, scopeId])

  useEffect(() => { load() }, [load])

  const openDetail = async (id: string) => {
    setError(null)
    try {
      const result = await growthAdminFetch<{ rfq: GrowthRfqRow }>(
        `/admin/growth/rfq/${id}?scope_id=${encodeURIComponent(scopeId)}`
      )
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
      const result = await growthAdminFetch<{ rfq: GrowthRfqRow }>(
        `/admin/growth/rfq/${detail.id}?scope_id=${encodeURIComponent(scopeId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus, note: note.trim() || undefined, scope_id: scopeId }),
        }
      )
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
        <input
          className={inputClass}
          value={scopeId}
          onChange={(event) => setScopeId(event.target.value.trim())}
          placeholder="scope_id"
          aria-label="线索 scope_id"
        />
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

interface SellerMetricThreshold {
  threshold_value: number
  target_value: number | null
  source: "platform_default" | "seller_override"
  updated_at: string | null
  updated_by: string | null
}

interface SellerMetricRow {
  key: string
  name: string
  category: string
  unit: "ratio" | "currency" | "number"
  formula: string
  window_days: number
  status: "ok" | "degraded" | "unavailable"
  value: number | null
  breakdown: Array<Record<string, unknown>>
  threshold: SellerMetricThreshold
  action: string
  reason: string | null
  data_sources: string[]
  dict_version: string
  currency_code?: string | null
  data_origin?: string | null
}

interface SellerMetricsResponse {
  range: { days: number; from: string; to: string }
  dict_version: string
  scope_id: string
  metrics: SellerMetricRow[]
}

interface SellerDrilldownResponse {
  key: string
  name: string
  rows: Array<Record<string, unknown>>
  count: number
  note?: string
}

function formatMetricValue(row: SellerMetricRow): string {
  if (row.value === null) return "-"
  if (row.unit === "ratio") return `${(row.value * 100).toFixed(2)}%`
  if (row.unit === "currency") return `${row.value.toLocaleString()} ${row.currency_code ?? ""}`.trim()
  return String(row.value)
}

function MetricsSection() {
  const [days, setDays] = useState(30)
  const [scopeId, setScopeId] = useState("default")
  const [data, setData] = useState<SellerMetricsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ key: string; threshold: string; target: string } | null>(null)
  const [drilldown, setDrilldown] = useState<SellerDrilldownResponse | null>(null)

  const load = useCallback(() => {
    setError(null)
    const params = new URLSearchParams({ days: String(days), scope_id: scopeId })
    growthAdminFetch<SellerMetricsResponse>(`/admin/growth/metrics?${params.toString()}`)
      .then((result) => setData(result))
      .catch((caught: unknown) => setError(caught instanceof GrowthAdminError ? caught.message : "指标加载失败"))
  }, [days, scopeId])

  useEffect(() => { load() }, [load])

  const saveThreshold = async () => {
    if (!editing) return
    setError(null)
    setNotice(null)
    try {
      await growthAdminFetch(`/admin/growth/thresholds/${editing.key}`, {
        method: "PUT",
        body: JSON.stringify({
          scope_id: scopeId,
          threshold_value: Number(editing.threshold),
          ...(editing.target !== "" ? { target_value: Number(editing.target) } : {}),
          updated_by: "admin-ui",
        }),
      })
      setEditing(null)
      setNotice("阈值覆盖已保存")
      load()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "阈值保存失败")
    }
  }

  const resetThreshold = async (key: string) => {
    setError(null)
    setNotice(null)
    try {
      await growthAdminFetch(`/admin/growth/thresholds/${key}?scope_id=${encodeURIComponent(scopeId)}`, { method: "DELETE" })
      setNotice("已恢复平台默认阈值")
      load()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "恢复默认失败")
    }
  }

  const openDrilldown = async (key: string) => {
    setError(null)
    try {
      const params = new URLSearchParams({ days: String(days), scope_id: scopeId, limit: "20" })
      const result = await growthAdminFetch<SellerDrilldownResponse>(
        `/admin/growth/metrics/${key}/drilldown?${params.toString()}`
      )
      setDrilldown(result)
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "下钻加载失败")
    }
  }

  return (
    <SectionShell
      title="卖家决策指标"
      description="10 个核心决策指标：缺数返回不可用/降级并说明原因；阈值默认由平台提供，卖家可按 scope_id 覆盖。"
    >
      <div className="flex flex-wrap items-center gap-2">
        <select className={inputClass} value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {[1, 7, 30, 90].map((value) => (
            <option key={value} value={value}>{value} 天</option>
          ))}
        </select>
        <input
          className={`${inputClass} w-40`}
          value={scopeId}
          onChange={(event) => setScopeId(event.target.value.trim() || "default")}
          placeholder="scope_id"
        />
        <Text size="xsmall" className="text-ui-fg-subtle">
          指标字典 {data?.dict_version ?? "-"}
        </Text>
      </div>
      <ErrorLine message={error} />
      {notice ? <Text size="small" className="text-ui-fg-subtle">{notice}</Text> : null}

      {data ? (
        <div className="overflow-x-auto rounded-lg border border-ui-border-base">
          <table className="w-full text-left text-sm">
            <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
              <tr>
                <th className="px-3 py-2">指标</th>
                <th className="px-3 py-2">当前值</th>
                <th className="px-3 py-2">状态</th>
                <th className="px-3 py-2">阈值/目标</th>
                <th className="px-3 py-2">建议动作</th>
                <th className="px-3 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {data.metrics.map((row) => (
                <tr key={row.key} className="border-t border-ui-border-base align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{row.name}</div>
                    <div className="text-xs text-ui-fg-subtle">{row.formula}</div>
                    <div className="font-mono text-[11px] text-ui-fg-subtle">{row.key}</div>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {formatMetricValue(row)}
                    {row.data_origin ? <div className="text-ui-fg-subtle">来源: {row.data_origin}</div> : null}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div>{row.status}</div>
                    {row.reason ? <div className="text-ui-fg-subtle">{row.reason}</div> : null}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div>{row.threshold.threshold_value} / {row.threshold.target_value ?? "-"}</div>
                    <div className="text-ui-fg-subtle">
                      {row.threshold.source === "seller_override" ? "卖家覆盖" : "平台默认"}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs">{row.action}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => openDrilldown(row.key)}>下钻</button>
                      <button
                        type="button"
                        className="rounded border border-ui-border-base px-2 py-0.5 text-xs"
                        onClick={() => setEditing({
                          key: row.key,
                          threshold: String(row.threshold.threshold_value),
                          target: row.threshold.target_value === null ? "" : String(row.threshold.target_value),
                        })}
                      >
                        调整阈值
                      </button>
                      {row.threshold.source === "seller_override" ? (
                        <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => resetThreshold(row.key)}>恢复默认</button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Text size="small" className="text-ui-fg-subtle">加载中…</Text>}

      {editing ? (
        <div className="rounded-lg border border-ui-border-base p-4">
          <Text size="small" weight="plus">调整阈值：{editing.key}（scope: {scopeId}）</Text>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-xs">阈值
              <input className={inputClass} value={editing.threshold} onChange={(event) => setEditing({ ...editing, threshold: event.target.value })} />
            </label>
            <label className="text-xs">目标值
              <input className={inputClass} value={editing.target} onChange={(event) => setEditing({ ...editing, target: event.target.value })} />
            </label>
            <button type="button" className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color" onClick={saveThreshold}>保存</button>
            <button type="button" className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => setEditing(null)}>取消</button>
          </div>
        </div>
      ) : null}

      {drilldown ? (
        <div className="rounded-lg border border-ui-border-base p-4">
          <div className="flex items-center justify-between">
            <Text size="small" weight="plus">下钻：{drilldown.name}（共 {drilldown.count} 条）</Text>
            <button type="button" className="text-xs text-ui-fg-subtle" onClick={() => setDrilldown(null)}>关闭</button>
          </div>
          {drilldown.note ? <Text size="xsmall" className="mt-2 text-ui-fg-subtle">{drilldown.note}</Text> : null}
          <pre className="mt-3 max-h-80 overflow-auto rounded bg-ui-bg-subtle p-3 text-[11px]">
            {JSON.stringify(drilldown.rows, null, 2)}
          </pre>
        </div>
      ) : null}
    </SectionShell>
  )
}

interface ProfitRateRow {
  rateId: string
  rateKey: string
  rateTypeId: string
  scopeType: string
  productId: string | null
  categoryCode: string | null
  marketCode: string | null
  channelCode: string | null
  hsCode: string | null
  calcMethod: string
  unitAmount: number | null
  percentRate: number | null
  percentBase: string | null
  currencyUomId: string
  effectiveFrom: string
  effectiveTo: string | null
  statusId: string
  sourceType: string
  sourceRef: string | null
}

interface ProfitGapRow {
  componentTypeId: string
  reason: string
  scope?: Record<string, unknown>
}

interface ProfitSummaryResponse {
  rows: Array<Record<string, unknown>>
  gaps?: ProfitGapRow[]
  coverage?: { netRevenueCovered?: number; netRevenueTotal?: number; ratio?: number | null }
}

interface ProfitSnapshotRow {
  landedCostId: string
  orderId: string
  orderItemSeqId: string
  productId: string
  statusId: string
  currencyUomId: string
  netRevenue: number
  totalCost: number | null
  grossProfit: number | null
  grossMarginRate: number | null
  missingComponents?: ProfitGapRow[]
  items?: Array<Record<string, unknown>>
}

function defaultDateRange(): { from: string; to: string } {
  const to = new Date()
  const from = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000)
  const fmt = (date: Date) => date.toISOString().slice(0, 10)
  return { from: fmt(from), to: fmt(to) }
}

const EMPTY_RATE_FORM = {
  rateTypeId: "PURCHASE",
  scopeType: "PRODUCT_MKT",
  productId: "",
  categoryCode: "",
  marketCode: "US",
  channelCode: "",
  hsCode: "",
  calcMethod: "FIXED_PER_UNIT",
  unitAmount: "",
  percentRate: "",
  percentBase: "",
  currencyUomId: "CNY",
  effectiveFrom: "",
  sourceType: "MANUAL",
  sourceRef: "",
}

function ProfitSection() {
  const [range, setRange] = useState(defaultDateRange)
  const [productId, setProductId] = useState("")
  const [marketCode, setMarketCode] = useState("")
  const [channelCode, setChannelCode] = useState("")
  const [rates, setRates] = useState<ProfitRateRow[] | null>(null)
  const [gaps, setGaps] = useState<ProfitGapRow[] | null>(null)
  const [resolved, setResolved] = useState<Array<{ componentTypeId: string; rate: ProfitRateRow }>>([])
  const [summary, setSummary] = useState<ProfitSummaryResponse | null>(null)
  const [snapshots, setSnapshots] = useState<ProfitSnapshotRow[] | null>(null)
  const [rateForm, setRateForm] = useState(EMPTY_RATE_FORM)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadRates = async () => {
    setError(null)
    try {
      const result = await growthAdminFetch<{ rates: ProfitRateRow[]; count: number }>(
        "/admin/growth/costs/rates?limit=100"
      )
      setRates(result.rates ?? [])
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "费率加载失败")
    }
  }

  useEffect(() => {
    void loadRates()
  }, [])

  const checkGaps = async () => {
    setError(null)
    setNotice(null)
    try {
      const params = new URLSearchParams()
      if (productId.trim()) params.set("productId", productId.trim())
      if (marketCode) params.set("marketCode", marketCode)
      if (channelCode) params.set("channelCode", channelCode)
      const result = await growthAdminFetch<{ gaps: ProfitGapRow[]; resolved: Array<{ componentTypeId: string; rate: ProfitRateRow }> }>(
        `/admin/growth/margin/gaps?${params.toString()}`
      )
      setGaps(result.gaps ?? [])
      setResolved(result.resolved ?? [])
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "缺口检查失败")
    }
  }

  const loadSummary = async () => {
    setError(null)
    setNotice(null)
    try {
      const params = new URLSearchParams({
        from: `${range.from} 00:00:00`,
        to: `${range.to} 23:59:59`,
        groupBy: "day",
      })
      const result = await growthAdminFetch<ProfitSummaryResponse>(
        `/admin/growth/margin/summary?${params.toString()}`
      )
      setSummary(result)
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "毛利汇总加载失败")
    }
  }

  const loadSnapshots = async () => {
    setError(null)
    setNotice(null)
    try {
      const params = new URLSearchParams({ limit: "20" })
      if (productId.trim()) params.set("productId", productId.trim())
      const result = await growthAdminFetch<{ snapshots: ProfitSnapshotRow[] }>(
        `/admin/growth/margin/waterfall?${params.toString()}`
      )
      setSnapshots(result.snapshots ?? [])
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "利润瀑布加载失败")
    }
  }

  const createRate = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        rateTypeId: rateForm.rateTypeId,
        scopeType: rateForm.scopeType,
        calcMethod: rateForm.calcMethod,
        currencyUomId: rateForm.currencyUomId,
        effectiveFrom: rateForm.effectiveFrom,
        sourceType: rateForm.sourceType,
      }
      for (const key of ["productId", "categoryCode", "marketCode", "channelCode", "hsCode", "sourceRef"] as const) {
        if (rateForm[key].trim()) payload[key] = rateForm[key].trim()
      }
      if (rateForm.unitAmount.trim()) payload.unitAmount = rateForm.unitAmount.trim()
      if (rateForm.percentRate.trim()) payload.percentRate = rateForm.percentRate.trim()
      if (rateForm.percentBase.trim()) payload.percentBase = rateForm.percentBase.trim()
      const result = await growthAdminFetch<{ rate: ProfitRateRow; replayed: boolean }>("/admin/growth/costs/rates", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(result.replayed ? "费率已存在（幂等重放）" : `费率已创建：${result.rate.rateId}`)
      await loadRates()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "费率创建失败")
    } finally {
      setBusy(false)
    }
  }

  const disableRate = async (rateId: string) => {
    setError(null)
    setNotice(null)
    try {
      await growthAdminFetch(`/admin/growth/costs/rates/${encodeURIComponent(rateId)}/disable`, {
        method: "POST",
        body: JSON.stringify({}),
      })
      setNotice(`费率已停用：${rateId}`)
      await loadRates()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "费率停用失败")
    }
  }

  return (
    <SectionShell
      title="利润与成本（P1a）"
      description="成本要素参数版本化维护、缺口检查、真实毛利汇总与订单行利润瀑布快照；缺参数只输出缺口，不编造默认值。"
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">商品ID
          <input className={`${inputClass} w-32`} value={productId} onChange={(event) => setProductId(event.target.value)} placeholder="CTN-001" />
        </label>
        <label className="text-xs">市场
          <select className={inputClass} value={marketCode} onChange={(event) => setMarketCode(event.target.value)}>
            <option value="">全部</option>
            {["US", "EU", "GB", "JP", "SEA", "ME"].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-xs">渠道
          <select className={inputClass} value={channelCode} onChange={(event) => setChannelCode(event.target.value)}>
            <option value="">全部</option>
            {["STOREFRONT", "LIVE", "PARK"].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-xs">开始
          <input type="date" className={inputClass} value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} />
        </label>
        <label className="text-xs">结束
          <input type="date" className={inputClass} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} />
        </label>
        <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => void checkGaps()}>检查缺口</button>
        <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => void loadSummary()}>查询毛利汇总</button>
        <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => void loadSnapshots()}>查询利润瀑布</button>
        <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => void loadRates()}>刷新费率</button>
      </div>
      <ErrorLine message={error} />
      {notice ? <Text size="small" className="text-ui-fg-subtle">{notice}</Text> : null}

      {gaps ? (
        <div className="rounded-lg border border-ui-border-base p-3">
          <Text size="small" weight="plus">成本缺口（{gaps.length}）</Text>
          {gaps.length === 0 ? <Text size="xsmall" className="text-ui-fg-subtle">8 个必需成本要素均已配置</Text> : (
            <table className="mt-2 w-full text-left text-xs">
              <thead className="text-ui-fg-subtle"><tr><th className="py-1">要素</th><th>原因</th><th>范围</th></tr></thead>
              <tbody>
                {gaps.map((gap, index) => (
                  <tr key={`${gap.componentTypeId}-${index}`} className="border-t border-ui-border-base">
                    <td className="py-1 font-mono">{gap.componentTypeId}</td>
                    <td>{gap.reason}</td>
                    <td className="font-mono text-[11px]">{JSON.stringify(gap.scope ?? {})}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {resolved.length > 0 ? <Text size="xsmall" className="mt-2 text-ui-fg-subtle">已解析要素：{resolved.map((item) => item.componentTypeId).join("、")}</Text> : null}
        </div>
      ) : null}

      {summary ? (
        <div className="rounded-lg border border-ui-border-base p-3">
          <Text size="small" weight="plus">真实毛利汇总</Text>
          <Text size="xsmall" className="text-ui-fg-subtle">
            覆盖率：{summary.coverage?.ratio ?? "-"}（覆盖净收入 {summary.coverage?.netRevenueCovered ?? "-"} / 总净收入 {summary.coverage?.netRevenueTotal ?? "-"}）
          </Text>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-ui-fg-subtle"><tr><th>分组</th><th>币种</th><th>净收入</th><th>成本</th><th>毛利</th><th>毛利率</th><th>行数(完整/缺口)</th></tr></thead>
              <tbody>
                {(summary.rows ?? []).map((row, index) => (
                  <tr key={index} className="border-t border-ui-border-base">
                    <td>{String(row.bucket ?? "")}</td>
                    <td>{String(row.currencyUomId ?? "")}</td>
                    <td>{String(row.netRevenue ?? "")}</td>
                    <td>{String(row.totalCost ?? "")}</td>
                    <td>{String(row.grossProfit ?? "")}</td>
                    <td>{row.grossMarginRate === null || row.grossMarginRate === undefined ? "-" : String(row.grossMarginRate)}</td>
                    <td>{String(row.lineCount ?? 0)}（{String(row.completeCount ?? 0)}/{String(row.incompleteCount ?? 0)}）</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {summary.gaps && summary.gaps.length > 0 ? <Text size="xsmall" className="mt-2 text-ui-fg-error">缺口：{summary.gaps.map((gap) => `${gap.componentTypeId}:${gap.reason}`).join("、")}</Text> : null}
        </div>
      ) : null}

      {snapshots ? (
        <div className="rounded-lg border border-ui-border-base p-3">
          <Text size="small" weight="plus">订单行利润瀑布快照（{snapshots.length}）</Text>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-ui-fg-subtle"><tr><th>订单/行</th><th>商品</th><th>状态</th><th>净收入</th><th>成本</th><th>毛利</th><th>毛利率</th><th>缺口/要素</th></tr></thead>
              <tbody>
                {snapshots.map((row) => (
                  <tr key={row.landedCostId} className="border-t border-ui-border-base align-top">
                    <td className="font-mono">{row.orderId}/{row.orderItemSeqId}</td>
                    <td>{row.productId}</td>
                    <td>{row.statusId}</td>
                    <td>{row.netRevenue} {row.currencyUomId}</td>
                    <td>{row.totalCost ?? "-"}</td>
                    <td>{row.grossProfit ?? "-"}</td>
                    <td>{row.grossMarginRate ?? "-"}</td>
                    <td>
                      {row.statusId === "INCOMPLETE"
                        ? (row.missingComponents ?? []).map((gap) => `${gap.componentTypeId}:${gap.reason}`).join("、")
                        : `${row.items?.length ?? 0} 项要素`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">成本要素费率</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>类型</th><th>范围</th><th>计算</th><th>币种</th><th>生效</th><th>来源</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              {(rates ?? []).map((rate) => (
                <tr key={rate.rateId} className="border-t border-ui-border-base">
                  <td className="font-mono">{rate.rateTypeId}</td>
                  <td className="font-mono text-[11px]">{rate.scopeType} {rate.productId ?? rate.categoryCode ?? ""} {rate.marketCode ?? ""} {rate.channelCode ?? ""} {rate.hsCode ?? ""}</td>
                  <td>{rate.calcMethod === "PERCENT" ? `${rate.percentRate} × ${rate.percentBase}` : rate.unitAmount}</td>
                  <td>{rate.currencyUomId}</td>
                  <td>{formatTime(rate.effectiveFrom)}</td>
                  <td>{rate.sourceType}{rate.sourceRef ? ` (${rate.sourceRef})` : ""}</td>
                  <td>{rate.statusId}</td>
                  <td>
                    {rate.statusId === "ACTIVE" ? (
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void disableRate(rate.rateId)}>停用</button>
                    ) : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">类型
            <select className={inputClass} value={rateForm.rateTypeId} onChange={(event) => setRateForm({ ...rateForm, rateTypeId: event.target.value })}>
              {["PURCHASE", "FIRST_LEG", "DUTY", "PAYMENT_FEE", "COMMISSION", "LAST_MILE", "RETURN_LOSS", "WAREHOUSE", "COMPLIANCE"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">范围
            <select className={inputClass} value={rateForm.scopeType} onChange={(event) => setRateForm({ ...rateForm, scopeType: event.target.value })}>
              {["PRODUCT_MKT_CH", "PRODUCT_MKT", "PRODUCT", "CATEGORY_MKT_CH", "CATEGORY_MKT", "CATEGORY"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">商品<input className={`${inputClass} w-28`} value={rateForm.productId} onChange={(event) => setRateForm({ ...rateForm, productId: event.target.value })} /></label>
          <label className="text-xs">品类<input className={`${inputClass} w-32`} value={rateForm.categoryCode} onChange={(event) => setRateForm({ ...rateForm, categoryCode: event.target.value })} /></label>
          <label className="text-xs">市场<input className={`${inputClass} w-20`} value={rateForm.marketCode} onChange={(event) => setRateForm({ ...rateForm, marketCode: event.target.value })} /></label>
          <label className="text-xs">渠道<input className={`${inputClass} w-28`} value={rateForm.channelCode} onChange={(event) => setRateForm({ ...rateForm, channelCode: event.target.value })} /></label>
          <label className="text-xs">HS<input className={`${inputClass} w-24`} value={rateForm.hsCode} onChange={(event) => setRateForm({ ...rateForm, hsCode: event.target.value })} /></label>
          <label className="text-xs">方式
            <select className={inputClass} value={rateForm.calcMethod} onChange={(event) => setRateForm({ ...rateForm, calcMethod: event.target.value })}>
              {["FIXED_PER_UNIT", "PERCENT"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">单价<input className={`${inputClass} w-24`} value={rateForm.unitAmount} onChange={(event) => setRateForm({ ...rateForm, unitAmount: event.target.value })} /></label>
          <label className="text-xs">比例<input className={`${inputClass} w-24`} value={rateForm.percentRate} onChange={(event) => setRateForm({ ...rateForm, percentRate: event.target.value })} /></label>
          <label className="text-xs">基数<input className={`${inputClass} w-32`} value={rateForm.percentBase} onChange={(event) => setRateForm({ ...rateForm, percentBase: event.target.value })} /></label>
          <label className="text-xs">币种<input className={`${inputClass} w-20`} value={rateForm.currencyUomId} onChange={(event) => setRateForm({ ...rateForm, currencyUomId: event.target.value })} /></label>
          <label className="text-xs">生效<input className={`${inputClass} w-44`} value={rateForm.effectiveFrom} onChange={(event) => setRateForm({ ...rateForm, effectiveFrom: event.target.value })} placeholder="2026-12-27 00:00:00" /></label>
          <label className="text-xs">来源<input className={`${inputClass} w-24`} value={rateForm.sourceType} onChange={(event) => setRateForm({ ...rateForm, sourceType: event.target.value })} /></label>
          <label className="text-xs">来源引用<input className={`${inputClass} w-32`} value={rateForm.sourceRef} onChange={(event) => setRateForm({ ...rateForm, sourceRef: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createRate()}>新增费率</button>
        </div>
      </div>
    </SectionShell>
  )
}

interface StockingWarehouseRow {
  warehouseId: string
  warehouseCode?: string
  warehouseName?: string
  warehouseType?: string
  platformCode?: string
  marketCode?: string
  countryCode?: string
  facilityId?: string
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
}

interface StockingParamRow {
  paramId: string
  paramType?: string
  scopeType?: string
  warehouseId?: string | null
  categoryCode?: string | null
  productId?: string | null
  paramValue?: number | string | null
  effectiveFrom?: string
  effectiveTo?: string | null
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
}

interface StockingInboundRow {
  inboundId: string
  requestId?: string
  warehouseId?: string
  productId?: string
  quantity?: number | string | null
  etaDate?: string | null
  statusId?: string
  sourceType?: string
  sourceRef?: string | null
}

interface StockingRuleRow {
  ruleVersionId: string
  name?: string
  statusId?: string
  effectiveFrom?: string
  effectiveTo?: string | null
  configHash?: string
  activatedBy?: string | null
  activatedDate?: string | null
  note?: string | null
}

interface StockingGapRow {
  code?: string
  field?: string
  reason?: string
}

interface StockingConfirmationRow {
  confirmationId: string
  adviceId?: string
  decision?: string
  confirmedQtyMin?: number | string | null
  confirmedQtyMax?: number | string | null
  confirmedBy?: string
  confirmedAt?: string
  note?: string | null
}

interface StockingAdviceRow {
  adviceId: string
  adviceKey?: string
  batchId?: string
  ruleVersionId?: string
  warehouseId?: string
  productId?: string
  categoryCode?: string
  marketCode?: string
  adviceType?: string
  qtyMin?: number | string | null
  qtyMax?: number | string | null
  reorderPoint?: number | string | null
  score?: number | string | null
  reasons?: unknown
  assumptions?: unknown
  gaps?: unknown
  asOfDate?: string
  createdDate?: string
  confirmation?: StockingConfirmationRow | null
}

interface StockingComputeResponse {
  batchId: string
  ruleVersionId: string
  asOfDate: string
  advice: StockingAdviceRow[]
  counts: Record<string, number>
  replayedCount: number
}

const STOCKING_ADVICE_LABEL: Record<string, string> = {
  STOCK: "建议备货",
  DO_NOT_STOCK: "不建议备货",
  TRIAL: "试销",
  INSUFFICIENT_DATA: "数据不足",
}

const STOCKING_DECISION_LABEL: Record<string, string> = {
  ADOPTED: "采纳",
  ADJUSTED: "调整",
  REJECTED: "驳回",
}

const EMPTY_WAREHOUSE_FORM = {
  warehouseCode: "",
  warehouseName: "",
  warehouseType: "PLATFORM",
  platformCode: "ALI",
  marketCode: "US",
  countryCode: "US",
  facilityId: "",
  sourceType: "MANUAL",
  sourceRef: "",
}

const EMPTY_PARAM_FORM = {
  paramType: "LEAD_TIME_DAYS",
  scopeType: "WAREHOUSE_CATEGORY",
  warehouseId: "",
  categoryCode: "DRONE",
  productId: "",
  paramValue: "",
  effectiveFrom: "",
  effectiveTo: "",
  sourceType: "MANUAL",
  sourceRef: "",
  note: "",
}

const EMPTY_INBOUND_FORM = {
  requestId: "",
  warehouseId: "",
  productId: "",
  quantity: "",
  etaDate: "",
  sourceType: "MANUAL",
  sourceRef: "",
}

const EMPTY_RULE_FORM = {
  ruleVersionId: "",
  name: "",
  effectiveFrom: "",
  effectiveTo: "",
  configJson: "{}",
  note: "",
}

const DEFAULT_RULE_CONFIG_JSON =
  '{"highTurnoverDays":120,"minHistoryDays":30,"minMarginRate":0.15,"minSampleOrders":10,"negativeGrowthThreshold":-0.3,"rangePct":0.2,"trialDays":14,"trialMaxDailySales":2,"trialMaxQty":100,"weights":{"demand":0.4,"margin":0.3,"return":0.1,"turnover":0.2}}'

function formatGaps(gaps: unknown): string {
  if (!Array.isArray(gaps)) return "-"
  return gaps
    .map((gap) => {
      if (!gap || typeof gap !== "object") return String(gap)
      const item = gap as StockingGapRow
      return `${item.code ?? item.field ?? "GAP"}:${item.reason ?? ""}`
    })
    .join("、")
}

function formatReasons(reasons: unknown): string {
  if (Array.isArray(reasons)) {
    return reasons
      .map((reason) => {
        if (typeof reason === "string") return reason
        if (reason && typeof reason === "object" && "code" in reason) {
          return String((reason as { code?: unknown }).code ?? JSON.stringify(reason))
        }
        return JSON.stringify(reason)
      })
      .join("、")
  }
  if (reasons === null || reasons === undefined) return "-"
  return typeof reasons === "string" ? reasons : JSON.stringify(reasons)
}

function StockingSection() {
  const [warehouses, setWarehouses] = useState<StockingWarehouseRow[]>([])
  const [params, setParams] = useState<StockingParamRow[]>([])
  const [inbounds, setInbounds] = useState<StockingInboundRow[]>([])
  const [rules, setRules] = useState<StockingRuleRow[]>([])
  const [advice, setAdvice] = useState<StockingAdviceRow[]>([])
  const [computeResult, setComputeResult] = useState<StockingComputeResponse | null>(null)
  const [confirmations, setConfirmations] = useState<StockingConfirmationRow[] | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<string>("")
  const [confirmForm, setConfirmForm] = useState({ decision: "ADOPTED", confirmedQtyMin: "", confirmedQtyMax: "", note: "" })
  const [filterProductId, setFilterProductId] = useState("")
  const [filterWarehouseId, setFilterWarehouseId] = useState("")
  const [filterAdviceType, setFilterAdviceType] = useState("")
  const [asOfDate, setAsOfDate] = useState("")
  const [warehouseForm, setWarehouseForm] = useState(EMPTY_WAREHOUSE_FORM)
  const [paramForm, setParamForm] = useState(EMPTY_PARAM_FORM)
  const [inboundForm, setInboundForm] = useState(EMPTY_INBOUND_FORM)
  const [ruleForm, setRuleForm] = useState(EMPTY_RULE_FORM)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadWarehouses = useCallback(async () => {
    const result = await growthAdminFetch<{ warehouses: StockingWarehouseRow[] }>("/admin/growth/warehouses/overseas?limit=100")
    setWarehouses(result.warehouses ?? [])
  }, [])

  const loadParams = useCallback(async () => {
    const result = await growthAdminFetch<{ params: StockingParamRow[] }>("/admin/growth/stocking/params?limit=100")
    setParams(result.params ?? [])
  }, [])

  const loadInbounds = useCallback(async () => {
    const result = await growthAdminFetch<{ inbounds: StockingInboundRow[] }>("/admin/growth/stocking/inbounds?limit=100")
    setInbounds(result.inbounds ?? [])
  }, [])

  const loadRules = useCallback(async () => {
    const result = await growthAdminFetch<{ rules: StockingRuleRow[] }>("/admin/growth/stocking/rules?limit=100")
    setRules(result.rules ?? [])
  }, [])

  const loadAdvice = useCallback(async () => {
    const search = new URLSearchParams({ limit: "100" })
    if (filterProductId.trim()) search.set("productId", filterProductId.trim())
    if (filterWarehouseId.trim()) search.set("warehouseId", filterWarehouseId.trim())
    if (filterAdviceType) search.set("adviceType", filterAdviceType)
    const result = await growthAdminFetch<{ advice: StockingAdviceRow[] }>(`/admin/growth/stocking/advice?${search.toString()}`)
    setAdvice(result.advice ?? [])
  }, [filterProductId, filterWarehouseId, filterAdviceType])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      growthAdminFetch<{ warehouses: StockingWarehouseRow[] }>("/admin/growth/warehouses/overseas?limit=100"),
      growthAdminFetch<{ params: StockingParamRow[] }>("/admin/growth/stocking/params?limit=100"),
      growthAdminFetch<{ inbounds: StockingInboundRow[] }>("/admin/growth/stocking/inbounds?limit=100"),
      growthAdminFetch<{ rules: StockingRuleRow[] }>("/admin/growth/stocking/rules?limit=100"),
      growthAdminFetch<{ advice: StockingAdviceRow[] }>("/admin/growth/stocking/advice?limit=100"),
    ])
      .then(([warehouseResult, paramResult, inboundResult, ruleResult, adviceResult]) => {
        if (cancelled) return
        setWarehouses(warehouseResult.warehouses ?? [])
        setParams(paramResult.params ?? [])
        setInbounds(inboundResult.inbounds ?? [])
        setRules(ruleResult.rules ?? [])
        setAdvice(adviceResult.advice ?? [])
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof GrowthAdminError ? caught.message : "备货数据加载失败")
      })
    return () => {
      cancelled = true
    }
  }, [])

  const createWarehouse = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const result = await growthAdminFetch<{ warehouse: StockingWarehouseRow }>("/admin/growth/warehouses/overseas", {
        method: "POST",
        body: JSON.stringify(warehouseForm),
      })
      setNotice(`海外仓已登记：${result.warehouse.warehouseId}`)
      await loadWarehouses()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "海外仓登记失败")
    } finally {
      setBusy(false)
    }
  }

  const createParam = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { ...paramForm }
      if (!paramForm.effectiveTo.trim()) delete payload.effectiveTo
      if (!paramForm.warehouseId.trim()) delete payload.warehouseId
      if (!paramForm.categoryCode.trim()) delete payload.categoryCode
      if (!paramForm.productId.trim()) delete payload.productId
      if (!paramForm.sourceRef.trim()) delete payload.sourceRef
      if (!paramForm.note.trim()) delete payload.note
      const result = await growthAdminFetch<{ param: StockingParamRow; replayed: boolean }>("/admin/growth/stocking/params", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(result.replayed ? "参数已存在（幂等重放）" : `参数已创建：${result.param.paramId}`)
      await loadParams()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "参数创建失败")
    } finally {
      setBusy(false)
    }
  }

  const createInbound = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { ...inboundForm }
      if (!inboundForm.etaDate.trim()) delete payload.etaDate
      if (!inboundForm.sourceRef.trim()) delete payload.sourceRef
      const result = await growthAdminFetch<{ inbound: StockingInboundRow; replayed: boolean }>("/admin/growth/stocking/inbounds", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(result.replayed ? "在途登记已存在（幂等重放）" : `在途已登记：${result.inbound.inboundId}`)
      await loadInbounds()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "在途登记失败")
    } finally {
      setBusy(false)
    }
  }

  const createRule = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { ...ruleForm }
      if (!ruleForm.effectiveTo.trim()) delete payload.effectiveTo
      if (!ruleForm.note.trim()) delete payload.note
      const result = await growthAdminFetch<{ rule: StockingRuleRow }>("/admin/growth/stocking/rules", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(`规则版本已创建（DRAFT）：${result.rule.ruleVersionId}`)
      await loadRules()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "规则创建失败")
    } finally {
      setBusy(false)
    }
  }

  const activateRule = async (ruleVersionId: string) => {
    setError(null)
    setNotice(null)
    try {
      const result = await growthAdminFetch<{ ruleVersionId: string; statusId: string; retiredRuleVersionId?: string | null }>(
        `/admin/growth/stocking/rules/${encodeURIComponent(ruleVersionId)}/activate`,
        { method: "POST", body: JSON.stringify({}) }
      )
      setNotice(
        result.retiredRuleVersionId
          ? `规则已激活：${result.ruleVersionId}（旧版本 ${result.retiredRuleVersionId} 已 RETIRED）`
          : `规则已激活：${result.ruleVersionId}`
      )
      await loadRules()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "规则激活失败")
    }
  }

  const computeAdvice = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {}
      if (filterWarehouseId.trim()) payload.warehouseId = filterWarehouseId.trim()
      if (filterProductId.trim()) payload.productId = filterProductId.trim()
      if (asOfDate.trim()) payload.asOfDate = asOfDate.trim()
      const result = await growthAdminFetch<StockingComputeResponse>("/admin/growth/stocking/advice/compute", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setComputeResult(result)
      setNotice(
        `建议已计算：批次 ${result.batchId}，规则 ${result.ruleVersionId}，共 ${result.advice.length} 条（幂等重放 ${result.replayedCount} 条）`
      )
      await loadAdvice()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "备货建议计算失败")
    } finally {
      setBusy(false)
    }
  }

  const confirmAdvice = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { decision: confirmForm.decision }
      if (confirmForm.confirmedQtyMin.trim()) payload.confirmedQtyMin = confirmForm.confirmedQtyMin.trim()
      if (confirmForm.confirmedQtyMax.trim()) payload.confirmedQtyMax = confirmForm.confirmedQtyMax.trim()
      if (confirmForm.note.trim()) payload.note = confirmForm.note.trim()
      const result = await growthAdminFetch<{ confirmation: StockingConfirmationRow; replayed: boolean }>(
        `/admin/growth/stocking/advice/${encodeURIComponent(confirmTarget)}/confirm`,
        { method: "POST", body: JSON.stringify(payload) }
      )
      setNotice(result.replayed ? "确认记录已存在（幂等重放）" : `已确认：${result.confirmation.confirmationId}`)
      setConfirmTarget("")
      await loadAdvice()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "备货建议确认失败")
    } finally {
      setBusy(false)
    }
  }

  const loadConfirmations = async (adviceId: string) => {
    setError(null)
    try {
      const result = await growthAdminFetch<{ confirmations: StockingConfirmationRow[] }>(
        `/admin/growth/stocking/advice/${encodeURIComponent(adviceId)}/confirmations`
      )
      setConfirmations(result.confirmations ?? [])
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "确认记录加载失败")
    }
  }

  return (
    <SectionShell
      title="海外仓备货决策（P1b）"
      description="按规则版本输出备货/不建议/试销/数据不足建议与缺口清单；人工确认只写决策与审计，不创建采购单、调拨或修改库存。"
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">海外仓ID
          <input className={`${inputClass} w-32`} value={filterWarehouseId} onChange={(event) => setFilterWarehouseId(event.target.value)} placeholder="WH-US-01" />
        </label>
        <label className="text-xs">商品ID
          <input className={`${inputClass} w-32`} value={filterProductId} onChange={(event) => setFilterProductId(event.target.value)} placeholder="UTSTK01" />
        </label>
        <label className="text-xs">建议类型
          <select className={inputClass} value={filterAdviceType} onChange={(event) => setFilterAdviceType(event.target.value)}>
            <option value="">全部</option>
            {Object.entries(STOCKING_ADVICE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs">计算日期
          <input type="date" className={inputClass} value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} />
        </label>
        <button type="button" disabled={busy} className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => void loadAdvice()}>查询建议</button>
        <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void computeAdvice()}>计算建议</button>
      </div>
      <ErrorLine message={error} />
      {notice ? <Text size="small" className="text-ui-fg-subtle">{notice}</Text> : null}

      {computeResult ? (
        <div className="rounded-lg border border-ui-border-base p-3">
          <Text size="small" weight="plus">本次计算汇总</Text>
          <Text size="xsmall" className="text-ui-fg-subtle">
            批次 {computeResult.batchId} · 规则 {computeResult.ruleVersionId} · asOfDate {computeResult.asOfDate} · 幂等重放 {computeResult.replayedCount} 条
          </Text>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(STOCKING_ADVICE_LABEL).map(([key, label]) => (
              <span key={key} className="rounded border border-ui-border-base px-2 py-0.5 text-xs">
                {label}：{computeResult.counts?.[key] ?? 0}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">备货建议（{advice.length}）</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle">
              <tr>
                <th>建议ID</th><th>海外仓/商品</th><th>类型</th><th>数量区间</th><th>补货点</th><th>评分</th>
                <th>理由</th><th>缺口</th><th>确认</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {advice.map((row) => (
                <tr key={row.adviceId} className="border-t border-ui-border-base align-top">
                  <td className="font-mono text-[11px]">{row.adviceId}<br />{row.asOfDate ?? ""}</td>
                  <td className="font-mono">{row.warehouseId}<br />{row.productId}</td>
                  <td>{STOCKING_ADVICE_LABEL[row.adviceType ?? ""] ?? row.adviceType}</td>
                  <td>{row.qtyMin ?? "-"} ~ {row.qtyMax ?? "-"}</td>
                  <td>{row.reorderPoint ?? "-"}</td>
                  <td>{row.score ?? "-"}</td>
                  <td className="max-w-xs">{formatReasons(row.reasons)}</td>
                  <td className="max-w-xs text-ui-fg-error">{formatGaps(row.gaps)}</td>
                  <td>
                    {row.confirmation
                      ? `${STOCKING_DECISION_LABEL[row.confirmation.decision ?? ""] ?? row.confirmation.decision} ${row.confirmation.confirmedQtyMin ?? "-"}~${row.confirmation.confirmedQtyMax ?? "-"}`
                      : "未确认"}
                  </td>
                  <td>
                    <div className="flex flex-col gap-1">
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => setConfirmTarget(row.adviceId)}>确认</button>
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void loadConfirmations(row.adviceId)}>记录</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {confirmTarget ? (
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded border border-ui-border-base p-2">
            <Text size="xsmall" className="w-full text-ui-fg-subtle">确认建议：{confirmTarget}（只写确认记录与审计）</Text>
            <label className="text-xs">决策
              <select className={inputClass} value={confirmForm.decision} onChange={(event) => setConfirmForm({ ...confirmForm, decision: event.target.value })}>
                {Object.entries(STOCKING_DECISION_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">下限<input className={`${inputClass} w-20`} value={confirmForm.confirmedQtyMin} onChange={(event) => setConfirmForm({ ...confirmForm, confirmedQtyMin: event.target.value })} /></label>
            <label className="text-xs">上限<input className={`${inputClass} w-20`} value={confirmForm.confirmedQtyMax} onChange={(event) => setConfirmForm({ ...confirmForm, confirmedQtyMax: event.target.value })} /></label>
            <label className="text-xs">备注<input className={`${inputClass} w-40`} value={confirmForm.note} onChange={(event) => setConfirmForm({ ...confirmForm, note: event.target.value })} /></label>
            <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void confirmAdvice()}>提交确认</button>
            <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => setConfirmTarget("")}>取消</button>
          </div>
        ) : null}
        {confirmations ? (
          <div className="mt-3 rounded border border-ui-border-base p-2">
            <Text size="small" weight="plus">确认记录（{confirmations.length}）</Text>
            <table className="mt-1 w-full text-left text-xs">
              <thead className="text-ui-fg-subtle"><tr><th>确认ID</th><th>决策</th><th>数量区间</th><th>确认人</th><th>时间</th><th>备注</th></tr></thead>
              <tbody>
                {confirmations.map((item) => (
                  <tr key={item.confirmationId} className="border-t border-ui-border-base">
                    <td className="font-mono">{item.confirmationId}</td>
                    <td>{STOCKING_DECISION_LABEL[item.decision ?? ""] ?? item.decision}</td>
                    <td>{item.confirmedQtyMin ?? "-"} ~ {item.confirmedQtyMax ?? "-"}</td>
                    <td>{item.confirmedBy}</td>
                    <td>{formatTime(item.confirmedAt)}</td>
                    <td>{item.note ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">规则版本（{rules.length}）</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>版本</th><th>名称</th><th>状态</th><th>生效</th><th>配置哈希</th><th>激活</th><th>操作</th></tr></thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.ruleVersionId} className="border-t border-ui-border-base">
                  <td className="font-mono">{rule.ruleVersionId}</td>
                  <td>{rule.name}</td>
                  <td>{rule.statusId}</td>
                  <td>{formatTime(rule.effectiveFrom)} ~ {rule.effectiveTo ? formatTime(rule.effectiveTo) : "长期"}</td>
                  <td className="font-mono text-[11px]">{rule.configHash}</td>
                  <td>{rule.activatedBy ? `${rule.activatedBy} @ ${formatTime(rule.activatedDate)}` : "-"}</td>
                  <td>
                    {rule.statusId === "DRAFT" || rule.statusId === "RETIRED" ? (
                      <button type="button" className="rounded border border-ui-border-base px-2 py-0.5 text-xs" onClick={() => void activateRule(rule.ruleVersionId)}>激活</button>
                    ) : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">版本号<input className={`${inputClass} w-32`} value={ruleForm.ruleVersionId} onChange={(event) => setRuleForm({ ...ruleForm, ruleVersionId: event.target.value })} placeholder="2026-12-27.2" /></label>
          <label className="text-xs">名称<input className={`${inputClass} w-36`} value={ruleForm.name} onChange={(event) => setRuleForm({ ...ruleForm, name: event.target.value })} /></label>
          <label className="text-xs">生效<input className={`${inputClass} w-44`} value={ruleForm.effectiveFrom} onChange={(event) => setRuleForm({ ...ruleForm, effectiveFrom: event.target.value })} placeholder="2026-12-27 00:00:00" /></label>
          <label className="text-xs">失效<input className={`${inputClass} w-44`} value={ruleForm.effectiveTo} onChange={(event) => setRuleForm({ ...ruleForm, effectiveTo: event.target.value })} placeholder="可留空" /></label>
          <label className="text-xs">备注<input className={`${inputClass} w-32`} value={ruleForm.note} onChange={(event) => setRuleForm({ ...ruleForm, note: event.target.value })} /></label>
          <button type="button" className="rounded border border-ui-border-base px-2 py-1 text-xs" onClick={() => setRuleForm({ ...ruleForm, configJson: DEFAULT_RULE_CONFIG_JSON })}>填入默认配置</button>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createRule()}>新增规则版本</button>
          <label className="w-full text-xs">配置 JSON
            <textarea className={`${inputClass} mt-1 h-20 font-mono`} value={ruleForm.configJson} onChange={(event) => setRuleForm({ ...ruleForm, configJson: event.target.value })} />
          </label>
        </div>
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">海外仓档案（{warehouses.length}）</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>ID</th><th>编码</th><th>名称</th><th>类型</th><th>平台</th><th>市场</th><th>国家</th><th>Facility</th><th>来源</th></tr></thead>
            <tbody>
              {warehouses.map((row) => (
                <tr key={row.warehouseId} className="border-t border-ui-border-base">
                  <td className="font-mono">{row.warehouseId}</td>
                  <td>{row.warehouseCode}</td>
                  <td>{row.warehouseName}</td>
                  <td>{row.warehouseType}</td>
                  <td>{row.platformCode}</td>
                  <td>{row.marketCode}</td>
                  <td>{row.countryCode}</td>
                  <td className="font-mono">{row.facilityId}</td>
                  <td>{row.sourceType}{row.sourceRef ? ` (${row.sourceRef})` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">编码<input className={`${inputClass} w-32`} value={warehouseForm.warehouseCode} onChange={(event) => setWarehouseForm({ ...warehouseForm, warehouseCode: event.target.value })} /></label>
          <label className="text-xs">名称<input className={`${inputClass} w-36`} value={warehouseForm.warehouseName} onChange={(event) => setWarehouseForm({ ...warehouseForm, warehouseName: event.target.value })} /></label>
          <label className="text-xs">类型
            <select className={inputClass} value={warehouseForm.warehouseType} onChange={(event) => setWarehouseForm({ ...warehouseForm, warehouseType: event.target.value })}>
              {["PLATFORM_OWNED", "PLATFORM_PARTNER", "THIRD_PARTY"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">平台
            <select className={inputClass} value={warehouseForm.platformCode} onChange={(event) => setWarehouseForm({ ...warehouseForm, platformCode: event.target.value })}>
              {["ALI", "BYTE", "EBAY", "OTHER"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">市场<input className={`${inputClass} w-20`} value={warehouseForm.marketCode} onChange={(event) => setWarehouseForm({ ...warehouseForm, marketCode: event.target.value })} /></label>
          <label className="text-xs">国家<input className={`${inputClass} w-16`} value={warehouseForm.countryCode} onChange={(event) => setWarehouseForm({ ...warehouseForm, countryCode: event.target.value })} /></label>
          <label className="text-xs">Facility<input className={`${inputClass} w-32`} value={warehouseForm.facilityId} onChange={(event) => setWarehouseForm({ ...warehouseForm, facilityId: event.target.value })} /></label>
          <label className="text-xs">来源<input className={`${inputClass} w-24`} value={warehouseForm.sourceType} onChange={(event) => setWarehouseForm({ ...warehouseForm, sourceType: event.target.value })} /></label>
          <label className="text-xs">来源引用<input className={`${inputClass} w-32`} value={warehouseForm.sourceRef} onChange={(event) => setWarehouseForm({ ...warehouseForm, sourceRef: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createWarehouse()}>登记海外仓</button>
        </div>
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">备货参数（{params.length}）</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>参数</th><th>范围</th><th>值</th><th>生效</th><th>来源</th><th>状态</th></tr></thead>
            <tbody>
              {params.map((row) => (
                <tr key={row.paramId} className="border-t border-ui-border-base">
                  <td className="font-mono">{row.paramType}</td>
                  <td className="font-mono text-[11px]">{row.scopeType} {row.warehouseId ?? ""} {row.categoryCode ?? ""} {row.productId ?? ""}</td>
                  <td>{row.paramValue}</td>
                  <td>{formatTime(row.effectiveFrom)} ~ {row.effectiveTo ? formatTime(row.effectiveTo) : "长期"}</td>
                  <td>{row.sourceType}{row.sourceRef ? ` (${row.sourceRef})` : ""}</td>
                  <td>{row.statusId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">参数类型
            <select className={inputClass} value={paramForm.paramType} onChange={(event) => setParamForm({ ...paramForm, paramType: event.target.value })}>
              {["LEAD_TIME_DAYS", "TRANSIT_DAYS", "MOQ", "SAFETY_STOCK_DAYS", "REVIEW_CYCLE_DAYS", "CAPITAL_COST_RATE", "MIN_HISTORY_DAYS", "MIN_SAMPLE_ORDERS", "GROWTH_LOOKBACK_DAYS"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">范围
            <select className={inputClass} value={paramForm.scopeType} onChange={(event) => setParamForm({ ...paramForm, scopeType: event.target.value })}>
              {["WAREHOUSE_CATEGORY", "WAREHOUSE_PRODUCT", "WAREHOUSE", "CATEGORY"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">海外仓<input className={`${inputClass} w-32`} value={paramForm.warehouseId} onChange={(event) => setParamForm({ ...paramForm, warehouseId: event.target.value })} /></label>
          <label className="text-xs">品类<input className={`${inputClass} w-36`} value={paramForm.categoryCode} onChange={(event) => setParamForm({ ...paramForm, categoryCode: event.target.value })} /></label>
          <label className="text-xs">商品<input className={`${inputClass} w-28`} value={paramForm.productId} onChange={(event) => setParamForm({ ...paramForm, productId: event.target.value })} /></label>
          <label className="text-xs">值<input className={`${inputClass} w-20`} value={paramForm.paramValue} onChange={(event) => setParamForm({ ...paramForm, paramValue: event.target.value })} /></label>
          <label className="text-xs">生效<input className={`${inputClass} w-44`} value={paramForm.effectiveFrom} onChange={(event) => setParamForm({ ...paramForm, effectiveFrom: event.target.value })} placeholder="2026-12-27 00:00:00" /></label>
          <label className="text-xs">失效<input className={`${inputClass} w-44`} value={paramForm.effectiveTo} onChange={(event) => setParamForm({ ...paramForm, effectiveTo: event.target.value })} placeholder="可留空" /></label>
          <label className="text-xs">来源<input className={`${inputClass} w-24`} value={paramForm.sourceType} onChange={(event) => setParamForm({ ...paramForm, sourceType: event.target.value })} /></label>
          <label className="text-xs">来源引用<input className={`${inputClass} w-32`} value={paramForm.sourceRef} onChange={(event) => setParamForm({ ...paramForm, sourceRef: event.target.value })} /></label>
          <label className="text-xs">备注<input className={`${inputClass} w-32`} value={paramForm.note} onChange={(event) => setParamForm({ ...paramForm, note: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createParam()}>新增参数</button>
        </div>
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">在途登记（{inbounds.length}）</Text>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>ID</th><th>请求号</th><th>海外仓/商品</th><th>数量</th><th>ETA</th><th>状态</th><th>来源</th></tr></thead>
            <tbody>
              {inbounds.map((row) => (
                <tr key={row.inboundId} className="border-t border-ui-border-base">
                  <td className="font-mono">{row.inboundId}</td>
                  <td className="font-mono text-[11px]">{row.requestId}</td>
                  <td className="font-mono">{row.warehouseId}/{row.productId}</td>
                  <td>{row.quantity}</td>
                  <td>{formatTime(row.etaDate)}</td>
                  <td>{row.statusId}</td>
                  <td>{row.sourceType}{row.sourceRef ? ` (${row.sourceRef})` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">请求号<input className={`${inputClass} w-32`} value={inboundForm.requestId} onChange={(event) => setInboundForm({ ...inboundForm, requestId: event.target.value })} /></label>
          <label className="text-xs">海外仓<input className={`${inputClass} w-32`} value={inboundForm.warehouseId} onChange={(event) => setInboundForm({ ...inboundForm, warehouseId: event.target.value })} /></label>
          <label className="text-xs">商品<input className={`${inputClass} w-28`} value={inboundForm.productId} onChange={(event) => setInboundForm({ ...inboundForm, productId: event.target.value })} /></label>
          <label className="text-xs">数量<input className={`${inputClass} w-20`} value={inboundForm.quantity} onChange={(event) => setInboundForm({ ...inboundForm, quantity: event.target.value })} /></label>
          <label className="text-xs">ETA<input className={`${inputClass} w-44`} value={inboundForm.etaDate} onChange={(event) => setInboundForm({ ...inboundForm, etaDate: event.target.value })} placeholder="可留空" /></label>
          <label className="text-xs">来源<input className={`${inputClass} w-24`} value={inboundForm.sourceType} onChange={(event) => setInboundForm({ ...inboundForm, sourceType: event.target.value })} /></label>
          <label className="text-xs">来源引用<input className={`${inputClass} w-32`} value={inboundForm.sourceRef} onChange={(event) => setInboundForm({ ...inboundForm, sourceRef: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createInbound()}>登记在途</button>
        </div>
      </div>
    </SectionShell>
  )
}

interface ComplianceRuleRow {
  ruleId: string
  ruleCode: string
  version: string
  categoryCode: string
  marketCode: string
  ruleTypeId: string
  title: string
  requirement?: string
  statusId: string
  effectiveState?: string
  effectiveFrom?: string
  effectiveTo?: string | null
  sourceUrl?: string
  sourceExcerpt?: string
  sourceRetrievedDate?: string
  reviewedBy?: string | null
  reviewedAt?: string | null
  estimatedCost?: string | number | null
  costCurrencyUomId?: string | null
  requiredEvidence?: Array<{ code: string; name: string; mandatory: boolean }>
  evidenceChecklist?: Array<{ code: string; name: string; mandatory: boolean; status: string; evidenceRef?: string | null }>
  missingEvidence?: string[]
}

interface ComplianceLookupData {
  status: string
  categoryCode: string
  marketCode: string
  productId?: string | null
  asOf?: string | null
  rules: ComplianceRuleRow[]
  gaps: Array<Record<string, unknown>>
  warnings: Array<{ code: string; message: string }>
  costSummary: {
    verified: Array<{ currencyUomId: string; amount: string | number }>
    reference: Array<{ currencyUomId: string; amount: string | number }>
    verifiedRulesMissingCost: string[]
  }
  counts: Record<string, number>
  disclaimer?: string
}

interface ComplianceGateCheckRow {
  checkId: string
  listingId?: string | null
  productId?: string | null
  categoryCode?: string
  marketCode?: string
  result: string
  summary: string
  checkedAt?: string
}

interface ComplianceGateResponse {
  gateCheck: ComplianceGateCheckRow
  lookup: ComplianceLookupData
  replayed: boolean
}

const COMPLIANCE_CATEGORIES = ["CONNECTED_VEHICLE", "DRONE", "UGV", "TEXTILE"]
const COMPLIANCE_MARKETS = ["US", "EU", "GB", "JP", "SEA", "ME"]
const COMPLIANCE_RULE_TYPES = ["CERTIFICATION", "TAX_REGISTRATION", "IMPORTER_QUALIFICATION", "PRIVACY", "LABELING", "HS_TARIFF"]
const COMPLIANCE_DEFAULT_EVIDENCE = '[{"code":"CERT_DOC","name":"认证证书","mandatory":true}]'

function ComplianceSection() {
  const [rules, setRules] = useState<ComplianceRuleRow[]>([])
  const [gateChecks, setGateChecks] = useState<ComplianceGateCheckRow[]>([])
  const [lookup, setLookup] = useState<ComplianceLookupData | null>(null)
  const [gateResult, setGateResult] = useState<ComplianceGateCheckRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filterCategory, setFilterCategory] = useState("")
  const [filterMarket, setFilterMarket] = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [reviewer, setReviewer] = useState("admin")
  const [reviewNote, setReviewNote] = useState("")
  const [lookupForm, setLookupForm] = useState({ categoryCode: "CONNECTED_VEHICLE", marketCode: "US", productId: "", asOf: "" })
  const [gateForm, setGateForm] = useState({ listingId: "", productId: "", categoryCode: "", marketCode: "", channelCode: "", requestId: "" })
  const [evidenceForm, setEvidenceForm] = useState({ ruleId: "", productId: "", evidenceType: "", evidenceRef: "" })
  const [ruleForm, setRuleForm] = useState({
    ruleCode: "",
    version: "2026-12-27.1",
    categoryCode: "CONNECTED_VEHICLE",
    marketCode: "US",
    ruleTypeId: "CERTIFICATION",
    title: "",
    requirement: "",
    requiredEvidence: COMPLIANCE_DEFAULT_EVIDENCE,
    estimatedCost: "",
    costCurrencyUomId: "",
    effectiveFrom: "2026-12-27 00:00:00",
    effectiveTo: "",
    sourceUrl: "",
    sourceExcerpt: "",
    sourceRetrievedDate: "2026-12-27 00:00:00",
  })

  const loadRules = useCallback(async () => {
    const search = new URLSearchParams({ limit: "100" })
    if (filterCategory) search.set("categoryCode", filterCategory)
    if (filterMarket) search.set("marketCode", filterMarket)
    if (filterStatus) search.set("statusId", filterStatus)
    const result = await growthAdminFetch<{ rules: ComplianceRuleRow[] }>(`/admin/growth/compliance/rules?${search.toString()}`)
    setRules(result.rules ?? [])
  }, [filterCategory, filterMarket, filterStatus])

  const loadGateChecks = useCallback(async () => {
    const result = await growthAdminFetch<{ checks: ComplianceGateCheckRow[] }>("/admin/growth/compliance/gate/checks?limit=20")
    setGateChecks(result.checks ?? [])
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      growthAdminFetch<{ rules: ComplianceRuleRow[] }>("/admin/growth/compliance/rules?limit=100"),
      growthAdminFetch<{ checks: ComplianceGateCheckRow[] }>("/admin/growth/compliance/gate/checks?limit=20"),
    ])
      .then(([ruleResult, checkResult]) => {
        if (cancelled) return
        setRules(ruleResult.rules ?? [])
        setGateChecks(checkResult.checks ?? [])
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof GrowthAdminError ? caught.message : "合规知识库加载失败")
      })
    return () => {
      cancelled = true
    }
  }, [])

  const runLookup = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const search = new URLSearchParams()
      if (lookupForm.categoryCode.trim()) search.set("categoryCode", lookupForm.categoryCode.trim())
      if (lookupForm.marketCode.trim()) search.set("marketCode", lookupForm.marketCode.trim())
      if (lookupForm.productId.trim()) search.set("productId", lookupForm.productId.trim())
      if (lookupForm.asOf.trim()) search.set("asOf", lookupForm.asOf.trim())
      const result = await growthAdminFetch<ComplianceLookupData>(`/admin/growth/compliance/lookup?${search.toString()}`)
      setLookup(result)
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "合规清单查询失败")
    } finally {
      setBusy(false)
    }
  }

  const runGate = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {}
      if (gateForm.listingId.trim()) payload.listingId = gateForm.listingId.trim()
      if (gateForm.productId.trim()) payload.productId = gateForm.productId.trim()
      if (gateForm.categoryCode.trim()) payload.categoryCode = gateForm.categoryCode.trim()
      if (gateForm.marketCode.trim()) payload.marketCode = gateForm.marketCode.trim()
      if (gateForm.channelCode.trim()) payload.channelCode = gateForm.channelCode.trim()
      if (gateForm.requestId.trim()) payload.requestId = gateForm.requestId.trim()
      const result = await growthAdminFetch<ComplianceGateResponse>("/admin/growth/compliance/gate/check", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setGateResult(result.gateCheck)
      setNotice(`门禁检查完成：${result.gateCheck.result}${result.replayed ? "（幂等重放）" : ""}`)
      await loadGateChecks()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "合规门禁检查失败")
    } finally {
      setBusy(false)
    }
  }

  const createRule = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { ...ruleForm }
      if (!ruleForm.effectiveTo.trim()) delete payload.effectiveTo
      if (!ruleForm.estimatedCost.trim()) delete payload.estimatedCost
      if (!ruleForm.costCurrencyUomId.trim()) delete payload.costCurrencyUomId
      const result = await growthAdminFetch<{ rule: ComplianceRuleRow; replayed: boolean }>("/admin/growth/compliance/rules", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(result.replayed ? "规则已存在（幂等重放）" : `候选规则已创建：${result.rule.ruleId}`)
      await loadRules()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "候选规则创建失败")
    } finally {
      setBusy(false)
    }
  }

  const transitionRule = async (ruleId: string, action: "submit-review" | "review" | "expire", payload: Record<string, unknown>) => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const result = await growthAdminFetch<{ rule: ComplianceRuleRow; replayed: boolean }>(
        `/admin/growth/compliance/rules/${encodeURIComponent(ruleId)}/${action}`,
        { method: "POST", body: JSON.stringify(payload) },
      )
      setNotice(`规则状态：${result.rule.statusId}${result.replayed ? "（幂等重放）" : ""}`)
      await loadRules()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "规则操作失败")
    } finally {
      setBusy(false)
    }
  }

  const registerEvidence = async () => {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const payload: Record<string, unknown> = {}
      if (evidenceForm.ruleId.trim()) payload.ruleId = evidenceForm.ruleId.trim()
      if (evidenceForm.productId.trim()) payload.productId = evidenceForm.productId.trim()
      if (evidenceForm.evidenceType.trim()) payload.evidenceType = evidenceForm.evidenceType.trim()
      if (evidenceForm.evidenceRef.trim()) payload.evidenceRef = evidenceForm.evidenceRef.trim()
      const result = await growthAdminFetch<{ evidence: { evidenceId: string }; replayed: boolean }>("/admin/growth/compliance/evidence", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      setNotice(result.replayed ? "证据已存在（幂等重放）" : `证据已登记：${result.evidence.evidenceId}`)
      if (lookup) await runLookup()
    } catch (caught) {
      setError(caught instanceof GrowthAdminError ? caught.message : "合规证据登记失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionShell title="合规知识库与门禁" description="公开资料候选规则（DRAFT/PENDING_REVIEW）→ 商家财务复核 VERIFIED → 门禁与成本承诺；未复核/过期/暂无规则不视为合规通过。">
      <ErrorLine message={error} />
      {notice && <Text size="small" className="text-ui-fg-interactive">{notice}</Text>}

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">规则筛选（{rules.length}）</Text>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs">品类
            <select className={inputClass} value={filterCategory} onChange={(event) => setFilterCategory(event.target.value)}>
              <option value="">全部</option>
              {COMPLIANCE_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">市场
            <select className={inputClass} value={filterMarket} onChange={(event) => setFilterMarket(event.target.value)}>
              <option value="">全部</option>
              {COMPLIANCE_MARKETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">状态
            <select className={inputClass} value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
              <option value="">全部</option>
              {["DRAFT", "PENDING_REVIEW", "VERIFIED", "EXPIRED"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">复核人（商家财务）<input className={`${inputClass} w-28`} value={reviewer} onChange={(event) => setReviewer(event.target.value)} /></label>
          <label className="text-xs">复核意见<input className={`${inputClass} w-40`} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} /></label>
          <button type="button" disabled={busy} className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => void loadRules()}>查询规则</button>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>规则</th><th>品类/市场/类型</th><th>标题</th><th>状态</th><th>生效</th><th>成本</th><th>来源</th><th>复核</th><th>操作</th></tr></thead>
            <tbody>
              {rules.map((row) => (
                <tr key={row.ruleId} className="border-t border-ui-border-base align-top">
                  <td className="font-mono">{row.ruleCode}@{row.version}</td>
                  <td>{row.categoryCode}/{row.marketCode}/{row.ruleTypeId}</td>
                  <td>{row.title}</td>
                  <td>{row.statusId}</td>
                  <td>{formatTime(row.effectiveFrom)} ~ {row.effectiveTo ? formatTime(row.effectiveTo) : "长期"}</td>
                  <td>{row.estimatedCost != null ? `${row.estimatedCost} ${row.costCurrencyUomId ?? ""}` : "待补充"}</td>
                  <td><a className="text-ui-fg-interactive underline" href={row.sourceUrl} target="_blank" rel="noreferrer">公开来源</a></td>
                  <td>{row.reviewedBy ? `${row.reviewedBy} ${row.reviewedAt ? formatTime(row.reviewedAt) : ""}` : "未复核"}</td>
                  <td className="flex flex-wrap gap-1">
                    {row.statusId === "DRAFT" && <button type="button" disabled={busy} className="rounded border border-ui-border-base px-2 py-0.5" onClick={() => void transitionRule(row.ruleId, "submit-review", {})}>提交复核</button>}
                    {row.statusId === "PENDING_REVIEW" && (
                      <>
                        <button type="button" disabled={busy} className="rounded border border-ui-border-base px-2 py-0.5" onClick={() => void transitionRule(row.ruleId, "review", { decision: "VERIFY", reviewer, note: reviewNote })}>复核通过</button>
                        <button type="button" disabled={busy} className="rounded border border-ui-border-base px-2 py-0.5" onClick={() => void transitionRule(row.ruleId, "review", { decision: "REJECT", reviewer, note: reviewNote })}>驳回</button>
                      </>
                    )}
                    {row.statusId !== "EXPIRED" && <button type="button" disabled={busy} className="rounded border border-ui-border-base px-2 py-0.5" onClick={() => void transitionRule(row.ruleId, "expire", { reason: reviewNote || "管理端标记过期" })}>标记过期</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs">规则编码<input className={`${inputClass} w-32`} value={ruleForm.ruleCode} onChange={(event) => setRuleForm({ ...ruleForm, ruleCode: event.target.value })} placeholder="US-FCC-NEW" /></label>
          <label className="text-xs">版本<input className={`${inputClass} w-28`} value={ruleForm.version} onChange={(event) => setRuleForm({ ...ruleForm, version: event.target.value })} /></label>
          <label className="text-xs">品类
            <select className={inputClass} value={ruleForm.categoryCode} onChange={(event) => setRuleForm({ ...ruleForm, categoryCode: event.target.value })}>
              {COMPLIANCE_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">市场
            <select className={inputClass} value={ruleForm.marketCode} onChange={(event) => setRuleForm({ ...ruleForm, marketCode: event.target.value })}>
              {COMPLIANCE_MARKETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">规则类型
            <select className={inputClass} value={ruleForm.ruleTypeId} onChange={(event) => setRuleForm({ ...ruleForm, ruleTypeId: event.target.value })}>
              {COMPLIANCE_RULE_TYPES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">标题<input className={`${inputClass} w-44`} value={ruleForm.title} onChange={(event) => setRuleForm({ ...ruleForm, title: event.target.value })} /></label>
          <label className="text-xs">来源 URL<input className={`${inputClass} w-56`} value={ruleForm.sourceUrl} onChange={(event) => setRuleForm({ ...ruleForm, sourceUrl: event.target.value })} placeholder="https://" /></label>
          <label className="text-xs">检索日期<input className={`${inputClass} w-40`} value={ruleForm.sourceRetrievedDate} onChange={(event) => setRuleForm({ ...ruleForm, sourceRetrievedDate: event.target.value })} /></label>
          <label className="text-xs">生效起<input className={`${inputClass} w-40`} value={ruleForm.effectiveFrom} onChange={(event) => setRuleForm({ ...ruleForm, effectiveFrom: event.target.value })} /></label>
          <label className="text-xs">生效止<input className={`${inputClass} w-40`} value={ruleForm.effectiveTo} onChange={(event) => setRuleForm({ ...ruleForm, effectiveTo: event.target.value })} placeholder="可留空" /></label>
          <label className="text-xs">单件估算成本<input className={`${inputClass} w-24`} value={ruleForm.estimatedCost} onChange={(event) => setRuleForm({ ...ruleForm, estimatedCost: event.target.value })} placeholder="可留空" /></label>
          <label className="text-xs">成本币种<input className={`${inputClass} w-16`} value={ruleForm.costCurrencyUomId} onChange={(event) => setRuleForm({ ...ruleForm, costCurrencyUomId: event.target.value })} placeholder="USD" /></label>
          <label className="w-full text-xs">要求描述<textarea className={`${inputClass} mt-1 h-14`} value={ruleForm.requirement} onChange={(event) => setRuleForm({ ...ruleForm, requirement: event.target.value })} /></label>
          <label className="w-full text-xs">来源摘录<textarea className={`${inputClass} mt-1 h-14`} value={ruleForm.sourceExcerpt} onChange={(event) => setRuleForm({ ...ruleForm, sourceExcerpt: event.target.value })} /></label>
          <label className="w-full text-xs">必需证据 JSON 数组（每项 code/name/mandatory）<textarea className={`${inputClass} mt-1 h-16 font-mono`} value={ruleForm.requiredEvidence} onChange={(event) => setRuleForm({ ...ruleForm, requiredEvidence: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void createRule()}>新增候选规则（DRAFT）</button>
        </div>
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">品类×市场合规清单 / 证据缺口 / 成本摘要</Text>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs">品类
            <select className={inputClass} value={lookupForm.categoryCode} onChange={(event) => setLookupForm({ ...lookupForm, categoryCode: event.target.value })}>
              {COMPLIANCE_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">市场
            <select className={inputClass} value={lookupForm.marketCode} onChange={(event) => setLookupForm({ ...lookupForm, marketCode: event.target.value })}>
              {COMPLIANCE_MARKETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">商品（可选）<input className={`${inputClass} w-32`} value={lookupForm.productId} onChange={(event) => setLookupForm({ ...lookupForm, productId: event.target.value })} /></label>
          <label className="text-xs">asOf<input className={`${inputClass} w-40`} value={lookupForm.asOf} onChange={(event) => setLookupForm({ ...lookupForm, asOf: event.target.value })} placeholder="可留空" /></label>
          <button type="button" disabled={busy} className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => void runLookup()}>查询合规清单</button>
        </div>
        {lookup && (
          <div className="mt-3 flex flex-col gap-y-2 text-xs">
            <Text size="small" weight="plus">状态：{lookup.status}（规则 {lookup.counts?.total ?? lookup.rules.length}，已复核生效 {lookup.counts?.verifiedActive ?? 0}，待复核/草稿 {(lookup.counts?.pendingReview ?? 0) + (lookup.counts?.draft ?? 0)}，过期 {lookup.counts?.expired ?? 0}）</Text>
            {lookup.warnings.length > 0 && (
              <div className="rounded border border-ui-border-base bg-ui-bg-subtle p-2">
                {lookup.warnings.map((item) => <div key={item.code}>⚠ {item.code}：{item.message}</div>)}
              </div>
            )}
            {lookup.gaps.length > 0 && (
              <div className="rounded border border-ui-border-error p-2">
                {lookup.gaps.map((gap, index) => <div key={index}>缺口：{String(gap.message ?? gap.ruleCode ?? "")}</div>)}
              </div>
            )}
            <div>
              已复核成本承诺：{lookup.costSummary.verified.length === 0 ? "暂无" : lookup.costSummary.verified.map((item) => `${item.amount} ${item.currencyUomId}`).join(" / ")}
              ；未复核参考估算：{lookup.costSummary.reference.length === 0 ? "暂无" : lookup.costSummary.reference.map((item) => `${item.amount} ${item.currencyUomId}`).join(" / ")}
              {lookup.costSummary.verifiedRulesMissingCost.length > 0 && `；缺成本已复核规则：${lookup.costSummary.verifiedRulesMissingCost.join(", ")}`}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-ui-fg-subtle"><tr><th>规则</th><th>状态/生效态</th><th>证据清单</th><th>估算成本</th><th>来源</th></tr></thead>
                <tbody>
                  {lookup.rules.map((rule) => (
                    <tr key={rule.ruleId} className="border-t border-ui-border-base align-top">
                      <td className="font-mono">{rule.ruleCode}@{rule.version}<div>{rule.title}</div></td>
                      <td>{rule.statusId}/{rule.effectiveState ?? "-"}</td>
                      <td>
                        {(rule.evidenceChecklist ?? []).map((item) => (
                          <div key={item.code}>{item.status === "PROVIDED" ? "✓" : "✗"} {item.code}{item.mandatory ? "（必需）" : "（可选）"}{item.evidenceRef ? ` ${item.evidenceRef}` : ""}</div>
                        ))}
                      </td>
                      <td>{rule.estimatedCost != null ? `${rule.estimatedCost} ${rule.costCurrencyUomId ?? ""}` : "待补充"}</td>
                      <td><a className="text-ui-fg-interactive underline" href={rule.sourceUrl} target="_blank" rel="noreferrer">来源</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {lookup.disclaimer && <Text size="xsmall" className="text-ui-fg-subtle">{lookup.disclaimer}</Text>}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-ui-border-base pt-3">
          <label className="text-xs">规则 ID<input className={`${inputClass} w-52`} value={evidenceForm.ruleId} onChange={(event) => setEvidenceForm({ ...evidenceForm, ruleId: event.target.value })} /></label>
          <label className="text-xs">商品（可选）<input className={`${inputClass} w-28`} value={evidenceForm.productId} onChange={(event) => setEvidenceForm({ ...evidenceForm, productId: event.target.value })} /></label>
          <label className="text-xs">证据类型<input className={`${inputClass} w-32`} value={evidenceForm.evidenceType} onChange={(event) => setEvidenceForm({ ...evidenceForm, evidenceType: event.target.value })} placeholder="CERT_DOC" /></label>
          <label className="text-xs">证据引用<input className={`${inputClass} w-40`} value={evidenceForm.evidenceRef} onChange={(event) => setEvidenceForm({ ...evidenceForm, evidenceRef: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded border border-ui-border-base px-3 py-1.5 text-xs" onClick={() => void registerEvidence()}>登记证据</button>
        </div>
      </div>

      <div className="rounded-lg border border-ui-border-base p-3">
        <Text size="small" weight="plus">合规门禁检查（Listing 发布预检接入）</Text>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs">Listing ID<input className={`${inputClass} w-40`} value={gateForm.listingId} onChange={(event) => setGateForm({ ...gateForm, listingId: event.target.value })} /></label>
          <label className="text-xs">商品<input className={`${inputClass} w-28`} value={gateForm.productId} onChange={(event) => setGateForm({ ...gateForm, productId: event.target.value })} /></label>
          <label className="text-xs">品类
            <select className={inputClass} value={gateForm.categoryCode} onChange={(event) => setGateForm({ ...gateForm, categoryCode: event.target.value })}>
              <option value="">由商品解析</option>
              {COMPLIANCE_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">市场
            <select className={inputClass} value={gateForm.marketCode} onChange={(event) => setGateForm({ ...gateForm, marketCode: event.target.value })}>
              <option value="">选择市场</option>
              {COMPLIANCE_MARKETS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="text-xs">渠道码<input className={`${inputClass} w-24`} value={gateForm.channelCode} onChange={(event) => setGateForm({ ...gateForm, channelCode: event.target.value })} placeholder="PARK" /></label>
          <label className="text-xs">请求号<input className={`${inputClass} w-32`} value={gateForm.requestId} onChange={(event) => setGateForm({ ...gateForm, requestId: event.target.value })} /></label>
          <button type="button" disabled={busy} className="rounded bg-ui-bg-interactive px-3 py-1.5 text-xs text-ui-fg-on-color disabled:opacity-50" onClick={() => void runGate()}>执行门禁检查</button>
        </div>
        {gateResult && (
          <div className="mt-2 text-xs">
            <Text size="small" weight="plus">{gateResult.result}：{gateResult.summary}</Text>
            <Text size="xsmall" className="text-ui-fg-subtle">检查 ID：{gateResult.checkId}；{gateResult.checkedAt ? formatTime(gateResult.checkedAt) : ""}</Text>
          </div>
        )}
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-ui-fg-subtle"><tr><th>时间</th><th>结果</th><th>Listing/商品</th><th>品类/市场</th><th>摘要</th></tr></thead>
            <tbody>
              {gateChecks.map((row) => (
                <tr key={row.checkId} className="border-t border-ui-border-base">
                  <td>{row.checkedAt ? formatTime(row.checkedAt) : "-"}</td>
                  <td>{row.result}</td>
                  <td className="font-mono text-[11px]">{row.listingId ?? "-"}/{row.productId ?? "-"}</td>
                  <td>{row.categoryCode}/{row.marketCode}</td>
                  <td>{row.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SectionShell>
  )
}

function HealthSection() {
  const [days, setDays] = useState(7)
  const [scopeId, setScopeId] = useState("default")
  const [data, setData] = useState<SellerHealthReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    let cancelled = false
    setBusy(true)
    setError(null)
    growthAdminFetch<SellerHealthReport>(
      `/admin/growth/health?days=${days}&scope_id=${encodeURIComponent(scopeId)}`
    )
      .then((result) => {
        if (!cancelled) setData(result)
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof GrowthAdminError ? caught.message : "健康度加载失败")
      })
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
    }
  }, [days, scopeId])

  useEffect(() => load(), [load])

  const exportBase = `/admin/growth/health/report?days=${days}&scope_id=${encodeURIComponent(scopeId)}`

  return (
    <SectionShell
      title="卖家健康度与周度诊断报告"
      description="七维健康度（流量/转化/履约/库存/毛利/合规/内容更新）、风险信号、上线激活清单与行动清单；缺失/blocked 项如实标注，不伪造分数。"
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">
          统计窗口
          <select className={inputClass} value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {[7, 14, 30, 90].map((value) => (
              <option key={value} value={value}>{value} 天</option>
            ))}
          </select>
        </label>
        <label className="text-xs">
          卖家范围（scope_id）
          <input
            className={`${inputClass} w-40`}
            value={scopeId}
            onChange={(event) => setScopeId(event.target.value)}
            placeholder="default"
          />
        </label>
        <button
          type="button"
          disabled={busy}
          className="rounded border border-ui-border-base px-3 py-1.5 text-xs disabled:opacity-50"
          onClick={() => load()}
        >
          {busy ? "计算中…" : "刷新"}
        </button>
        <a
          className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
          href={`${exportBase}&format=json&download=1`}
          target="_blank"
          rel="noreferrer"
        >
          导出 JSON
        </a>
        <a
          className="rounded border border-ui-border-base px-3 py-1.5 text-xs text-ui-fg-interactive"
          href={`${exportBase}&format=markdown&download=1`}
          target="_blank"
          rel="noreferrer"
        >
          导出 Markdown
        </a>
      </div>
      <ErrorLine message={error} />
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <StatCard label="综合得分" value={data.overall.score === null ? "未评分" : data.overall.score} />
            <StatCard label="综合状态" value={data.overall.status} />
            <StatCard label="权重覆盖率" value={data.overall.coverage} />
            <StatCard label="风险信号" value={data.risk_signals.length} />
            <StatCard label="待办行动" value={data.action_plan.filter((item) => item.status === "todo").length} />
          </div>
          <Text size="xsmall" className="text-ui-fg-subtle">
            窗口 {data.window.days} 天（{formatTime(data.window.from)} ~ {formatTime(data.window.to)}）；{data.overall.explanation}
          </Text>

          <div className="rounded-lg border border-ui-border-base p-3">
            <Text size="small" weight="plus">七维健康度评分</Text>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-ui-fg-subtle">
                  <tr><th>维度</th><th>权重</th><th>状态</th><th>得分</th><th>窗口</th><th>原因</th><th>下钻</th></tr>
                </thead>
                <tbody>
                  {data.dimensions.map((dimension) => (
                    <tr key={dimension.key} className="border-t border-ui-border-base align-top">
                      <td>{dimension.name}<div className="text-ui-fg-subtle">{dimension.key}</div></td>
                      <td>{dimension.weight}</td>
                      <td>{dimension.status}</td>
                      <td>{dimension.score === null ? "-" : dimension.score}</td>
                      <td>{dimension.window}</td>
                      <td>{dimension.reason ?? "-"}</td>
                      <td>
                        {dimension.drilldown ? (
                          <a
                            className="text-ui-fg-interactive underline"
                            href={dimension.drilldown.api_path}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {dimension.drilldown.label}
                          </a>
                        ) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-ui-border-base p-3">
            <Text size="small" weight="plus">风险信号</Text>
            {data.risk_signals.length === 0 ? (
              <Text size="xsmall" className="mt-2 text-ui-fg-subtle">窗口内未触发风险信号。</Text>
            ) : (
              <ul className="mt-2 space-y-2 text-xs">
                {data.risk_signals.map((risk) => (
                  <li key={risk.code} className="rounded border border-ui-border-base p-2">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="rounded bg-ui-bg-subtle px-1.5 py-0.5 font-mono">{risk.severity}</span>
                      <span className="font-mono">{risk.code}</span>
                      <Text size="small" weight="plus">{risk.title}</Text>
                    </div>
                    <div className="mt-1">{risk.detail}</div>
                    <div className="mt-1 text-ui-fg-subtle">建议：{risk.suggested_action}</div>
                    {risk.drilldown && (
                      <a
                        className="mt-1 inline-block text-ui-fg-interactive underline"
                        href={risk.drilldown.api_path}
                        target="_blank"
                        rel="noreferrer"
                      >
                        下钻：{risk.drilldown.label}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-ui-border-base p-3">
              <Text size="small" weight="plus">行动清单</Text>
              {data.action_plan.length === 0 ? (
                <Text size="xsmall" className="mt-2 text-ui-fg-subtle">暂无待办行动项。</Text>
              ) : (
                <ul className="mt-2 space-y-1 text-xs">
                  {data.action_plan.map((action) => (
                    <li key={action.id} className="border-t border-ui-border-base pt-1">
                      <span className="mr-1 font-mono">{action.priority}</span>
                      <span className="mr-1">{action.status === "blocked" ? "（blocked）" : ""}</span>
                      <span>{action.title}</span>
                      <div className="text-ui-fg-subtle">{action.detail}</div>
                      {action.drilldown && (
                        <a
                          className="text-ui-fg-interactive underline"
                          href={action.drilldown.api_path}
                          target="_blank"
                          rel="noreferrer"
                        >
                          下钻：{action.drilldown.label}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border border-ui-border-base p-3">
              <Text size="small" weight="plus">上线激活清单</Text>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-ui-fg-subtle"><tr><th>项目</th><th>状态</th><th>说明</th></tr></thead>
                  <tbody>
                    {data.activation_checklist.map((item) => (
                      <tr key={item.key} className="border-t border-ui-border-base align-top">
                        <td>{item.name}<div className="text-ui-fg-subtle">{item.key}</div></td>
                        <td>{item.status}</td>
                        <td>
                          {item.detail}
                          {item.drilldown && (
                            <a
                              className="ml-1 text-ui-fg-interactive underline"
                              href={item.drilldown.api_path}
                              target="_blank"
                              rel="noreferrer"
                            >
                              下钻
                            </a>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-ui-border-base p-3 text-xs">
            <Text size="small" weight="plus">blocked 与缺失数据</Text>
            <div className="mt-1">
              {data.blocked.length === 0 ? "blocked 项：无" : data.blocked.map((item) => (
                <div key={item.code}>blocked：{item.source}（{item.code}）— {item.reason}</div>
              ))}
            </div>
            <div className="mt-1 text-ui-fg-subtle">
              {data.missing_data.length === 0 ? "缺失数据：无" : data.missing_data.map((item) => (
                <div key={`${item.scope}:${item.key}`}>缺失：{item.scope}/{item.key}（{item.status}）— {item.reason}</div>
              ))}
            </div>
          </div>

          <Text size="xsmall" className="text-ui-fg-subtle">
            报告哈希：{data.report_hash}；生成时间：{formatTime(data.generated_at)}；{data.disclaimer}
          </Text>
        </>
      )}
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
        {activeTab === "metrics" && <MetricsSection />}
        {activeTab === "profit" && <ProfitSection />}
        {activeTab === "stocking" && <StockingSection />}
        {activeTab === "compliance" && <ComplianceSection />}
        {activeTab === "health" && <HealthSection />}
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
