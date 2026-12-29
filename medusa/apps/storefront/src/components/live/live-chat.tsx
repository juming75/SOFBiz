"use client"

import { useEffect, useRef, useState } from "react"
import type { LiveMessage } from "@/lib/live/types"
import { formatTime } from "@/lib/live/labels"
import { AiBadge } from "./live-badges"
import { useLiveSpeech } from "./use-live-speech"
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"
import { localizedMessageContent } from "@/lib/live/i18n/content"

function MessageBubble({
  message,
  speaking,
  onReplay,
}: {
  message: LiveMessage
  speaking?: boolean
  onReplay?: (m: LiveMessage) => void
}) {
  const { locale, t } = useLiveLocale()
  const isRobot = message.roleTypeId === "ROBOT"
  const isSystem = message.roleTypeId === "SYSTEM"

  // 固定演示消息（含系统券）命中英语映射时整体替换；否则系统券仍解析 JSON 取 text
  let content = localizedMessageContent(message, locale)
  if (content === message.content && isSystem && message.msgType === "COUPON") {
    try {
      const parsed = JSON.parse(message.content) as { text?: string; couponCode?: string }
      content =
        parsed.text || t("couponFallback", { code: parsed.couponCode ?? "" })
    } catch {
      // 保留原始文本
    }
  }

  if (isSystem) {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-full bg-amber-400/15 px-3 py-1 text-center text-[11px] leading-relaxed text-amber-200">
          🎟 {content}
        </span>
      </div>
    )
  }

  const roleLabel = isRobot
    ? "小C"
    : message.roleTypeId === "HOST"
      ? t("roleHost")
      : t("roleViewer")

  return (
    <div className={`flex flex-col gap-1 ${isRobot ? "items-start" : "items-start"}`}>
      <div className="flex items-center gap-1.5">
        <span className={`text-[11px] font-bold ${isRobot ? "text-accent" : "text-white/45"}`}>
          {roleLabel}
        </span>
        {isRobot && <AiBadge size="sm" />}
        <span className="text-[10px] text-white/30">{formatTime(message.createdDate)}</span>
        {isRobot && onReplay && (
          <button
            type="button"
            onClick={() => onReplay(message)}
            title={t("readReplyTitle")}
            aria-label={t("readReplyTitle")}
            className={`ml-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[10px] transition-colors ${
              speaking ? "bg-accent text-white" : "bg-white/10 text-white/55 hover:bg-accent/30 hover:text-white"
            }`}
          >
            {speaking ? "🔊" : "▶"}
          </button>
        )}
      </div>
      <p
        className={`max-w-[92%] whitespace-pre-wrap break-words px-3 py-2 text-[13px] leading-relaxed ${
          isRobot
            ? "border border-accent/25 bg-accent/10 text-white/90"
            : "bg-white/10 text-white/85"
        }`}
      >
        {content}
        {message.pending && <span className="ml-1 text-[10px] text-white/35">{t("sending")}</span>}
      </p>
    </div>
  )
}

export function LiveChat({
  messages,
  onSend,
  disabled,
}: {
  messages: LiveMessage[]
  onSend: (content: string) => Promise<void>
  disabled?: boolean
}) {
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const speech = useLiveSpeech()
  const { locale, t } = useLiveLocale()
  // 已见过的最后一条 ROBOT 消息 id：开启语音前的历史消息不补播
  const lastRobotIdRef = useRef<string | null>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length])

  // 新 ROBOT 消息自动播报（开关开启时）；朗读文本与语种跟随当前 locale
  useEffect(() => {
    let lastRobot: LiveMessage | null = null
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].roleTypeId === "ROBOT") {
        lastRobot = messages[i]
        break
      }
    }
    if (!lastRobot) return
    const id = lastRobot.liveMessageId ?? null
    if (id && lastRobotIdRef.current !== id) {
      lastRobotIdRef.current = id
      if (speech.enabled) {
        speech.speak(localizedMessageContent(lastRobot, locale), `robot:${id}`, { lang: locale })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, speech.enabled, locale])

  function handleReplay(m: LiveMessage) {
    const id = m.liveMessageId ?? `${m.content.slice(0, 16)}`
    speech.speak(localizedMessageContent(m, locale), `robot:${id}`, {
      force: true,
      lang: locale,
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const content = draft.trim()
    if (!content || sending) return
    setSending(true)
    setError(null)
    try {
      await onSend(content)
      setDraft("")
    } catch (err) {
      setError(err instanceof Error ? err.message : t("sendFailed"))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#15181f]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
        <h3 className="text-[13px] font-bold text-white">{t("chatTitle")}</h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => speech.toggle()}
            title={speech.enabled ? t("voiceOnTitle") : t("voiceOffTitle")}
            aria-pressed={speech.enabled}
            className={`flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition-colors ${
              speech.enabled
                ? "border-accent/50 bg-accent/20 text-accent"
                : "border-white/15 bg-white/5 text-white/55 hover:text-white"
            }`}
          >
            <span>{speech.enabled ? "🔊" : "🔇"}</span>
            <span>{speech.enabled ? t("voiceOnLabel") : t("voiceOffLabel")}</span>
          </button>
          <span className="text-[10px] text-white/40">{t("messageCount", { n: messages.length })}</span>
        </div>
      </div>

      <div ref={scrollRef} className="live-chat-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages.length === 0 && (
          <p className="pt-8 text-center text-xs text-white/35">{t("chatEmpty")}</p>
        )}
        {messages.map((m) => (
          <MessageBubble
            key={m.clientTempId ?? m.liveMessageId}
            message={m}
            speaking={
              m.roleTypeId === "ROBOT" &&
              speech.speakingKey?.startsWith(
                `robot:${m.liveMessageId ?? m.content.slice(0, 16)}#`
              ) === true
            }
            onReplay={m.roleTypeId === "ROBOT" ? handleReplay : undefined}
          />
        ))}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-white/10 p-3">
        {error && <p className="mb-2 text-[11px] text-red-400">{error}</p>}
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 500))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                void handleSubmit(e)
              }
            }}
            rows={1}
            placeholder={disabled ? t("inputEndedPlaceholder") : t("inputPlaceholder")}
            disabled={disabled || sending}
            className="max-h-24 min-h-[40px] flex-1 resize-none border border-white/15 bg-white/5 px-3 py-2 text-[13px] text-white placeholder:text-white/30 focus:border-accent focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={disabled || sending || !draft.trim()}
            data-live-track="live_chat_send"
            className="h-10 shrink-0 bg-accent px-4 text-[13px] font-bold text-white transition-colors hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("send")}
          </button>
        </div>
      </form>
    </div>
  )
}
