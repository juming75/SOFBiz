import { useState } from "react"
import { Badge, Button, Heading, Text, toast } from "@medusajs/ui"
import { adminFetch, inputClass, LiveRobotConfig, optionalText } from "./shared"

interface RobotDraft {
  storeId: string
  configName: string
  agentId: string
  agentEndpoint: string
  modelName: string
  voiceId: string
  avatarUrl: string
  aiLabelText: string
  moderationWords: string
  knowledgeScope: string
  enabled: string
}

function emptyRobotDraft(): RobotDraft {
  return {
    storeId: "9000",
    configName: "",
    agentId: "",
    agentEndpoint: "",
    modelName: "",
    voiceId: "",
    avatarUrl: "/live2d/hiyori/Hiyori.model3.json",
    aiLabelText: "本直播间由 AI 虚拟主播提供讲解",
    moderationWords: "",
    knowledgeScope: "",
    enabled: "Y",
  }
}

const RobotConfigsSection = ({
  configs,
  loading,
  onReload,
}: {
  configs: LiveRobotConfig[]
  loading: boolean
  onReload: () => void
}) => {
  const [showAdd, setShowAdd] = useState(false)
  const [draft, setDraft] = useState<RobotDraft>(emptyRobotDraft())
  const [busy, setBusy] = useState(false)

  async function handleCreate() {
    const storeId = optionalText(draft.storeId)
    const configName = optionalText(draft.configName)
    if (!storeId || !configName) {
      toast.error("请填写 storeId 与配置名称")
      return
    }
    setBusy(true)
    try {
      const payload: Record<string, unknown> = { storeId, configName, enabled: draft.enabled }
      const optionalKeys: Array<keyof RobotDraft> = [
        "agentId",
        "agentEndpoint",
        "modelName",
        "voiceId",
        "avatarUrl",
        "aiLabelText",
        "moderationWords",
        "knowledgeScope",
      ]
      optionalKeys.forEach((key) => {
        const value = optionalText(draft[key])
        if (value !== undefined) payload[key] = value
      })
      await adminFetch("/admin/live/robot-configs", {
        method: "POST",
        body: JSON.stringify(payload),
      })
      toast.success("机器人配置已创建")
      setDraft(emptyRobotDraft())
      setShowAdd(false)
      onReload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "创建机器人配置失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="divide-y">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <Heading level="h2">机器人与数字人配置</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            配置 agentId/agentEndpoint/模型/音色/数字人 avatarUrl/敏感词/AI 标识文案；创建后在「直播间设置」中绑定到房间
          </Text>
        </div>
        <div className="flex gap-x-2">
          <Button size="small" variant="secondary" onClick={onReload} disabled={loading}>
            刷新
          </Button>
          <Button size="small" onClick={() => setShowAdd((v) => !v)}>
            {showAdd ? "收起" : "新建配置"}
          </Button>
        </div>
      </div>

      {showAdd && (
        <div className="space-y-3 bg-ui-bg-subtle px-6 py-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              店铺 storeId
              <input
                className={inputClass}
                value={draft.storeId}
                onChange={(e) => setDraft({ ...draft, storeId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              配置名称 configName
              <input
                className={inputClass}
                value={draft.configName}
                placeholder="小C 工业品导购"
                onChange={(e) => setDraft({ ...draft, configName: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              启用
              <select
                className={inputClass}
                value={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.value })}
              >
                <option value="Y">启用</option>
                <option value="N">停用</option>
              </select>
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              agentId
              <input
                className={inputClass}
                value={draft.agentId}
                placeholder="CARPAI_MCP_LIVE_GD"
                onChange={(e) => setDraft({ ...draft, agentId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              agentEndpoint（MCP，http(s) 时走真实调用）
              <input
                className={inputClass}
                value={draft.agentEndpoint}
                placeholder="留空走本地降级应答"
                onChange={(e) => setDraft({ ...draft, agentEndpoint: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              模型 modelName
              <input
                className={inputClass}
                value={draft.modelName}
                placeholder="carpai-live-sales-v1"
                onChange={(e) => setDraft({ ...draft, modelName: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              音色 voiceId
              <input
                className={inputClass}
                value={draft.voiceId}
                placeholder="zh_CN-huayan-medium"
                onChange={(e) => setDraft({ ...draft, voiceId: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              数字人模型 avatarUrl（.model3.json）
              <input
                className={inputClass}
                value={draft.avatarUrl}
                onChange={(e) => setDraft({ ...draft, avatarUrl: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              AI 标识文案 aiLabelText
              <input
                className={inputClass}
                value={draft.aiLabelText}
                onChange={(e) => setDraft({ ...draft, aiLabelText: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle md:col-span-2">
              敏感词 moderationWords（逗号分隔）
              <input
                className={inputClass}
                value={draft.moderationWords}
                placeholder="最先进,最好,第一,国家级,顶级"
                onChange={(e) => setDraft({ ...draft, moderationWords: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-y-1 text-xs text-ui-fg-subtle">
              知识范围 knowledgeScope
              <input
                className={inputClass}
                value={draft.knowledgeScope}
                placeholder="本场商品/价格/库存/优惠券"
                onChange={(e) => setDraft({ ...draft, knowledgeScope: e.target.value })}
              />
            </label>
          </div>
          <div className="flex justify-end gap-x-2">
            <Button size="small" variant="transparent" onClick={() => setShowAdd(false)}>
              取消
            </Button>
            <Button size="small" isLoading={busy} onClick={() => void handleCreate()}>
              保存配置
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">加载机器人配置…</Text>
      ) : configs.length === 0 ? (
        <Text className="px-6 py-4 text-ui-fg-subtle">暂无机器人配置，点击「新建配置」创建。</Text>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-ui-border-base text-ui-fg-subtle">
              <tr>
                <th className="px-6 py-2 text-left font-medium">配置</th>
                <th className="px-4 py-2 text-left font-medium">店铺</th>
                <th className="px-4 py-2 text-left font-medium">Agent / 模型</th>
                <th className="px-4 py-2 text-left font-medium">音色 / 数字人</th>
                <th className="px-4 py-2 text-left font-medium">AI 标识</th>
                <th className="px-4 py-2 text-left font-medium">状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ui-border-base">
              {configs.map((config) => (
                <tr key={config.robotConfigId}>
                  <td className="px-6 py-3">
                    <div className="font-medium">{config.configName}</div>
                    <div className="font-mono text-xs text-ui-fg-subtle">{config.robotConfigId}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{config.storeId}</td>
                  <td className="px-4 py-3 text-xs">
                    <div>{config.agentId ?? "-"}</div>
                    <div className="text-ui-fg-subtle">{config.modelName ?? "-"}</div>
                    <div className="max-w-[220px] truncate text-ui-fg-subtle">{config.agentEndpoint ?? "本地降级"}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div>{config.voiceId ?? "-"}</div>
                    <div className="max-w-[220px] truncate text-ui-fg-subtle">{config.avatarUrl ?? "-"}</div>
                  </td>
                  <td className="max-w-[220px] px-4 py-3 text-xs">{config.aiLabelText ?? "-"}</td>
                  <td className="px-4 py-3">
                    <Badge size="2xsmall" color={config.enabled === "N" ? "grey" : "green"}>
                      {config.enabled === "N" ? "停用" : "启用"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default RobotConfigsSection
