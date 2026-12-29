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
  light = false,
  onReplay,
}: {
  message: LiveMessage
  speaking?: boolean
  /** 淘宝风格白色聊天面板；默认深色，保持直播间原外观 */
  light?: boolean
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
        <span
          className={
            light
              ? "rounded-full bg-amber-50 px-3 py-1 text-center text-[11px] leading-relaxed text-amber-700 ring-1 ring-amber-200"
              : "rounded-full bg-amber-400/15 px-3 py-1 text-center text-[11px] leading-relaxed text-amber-200"
          }
        >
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

  const roleNameClass = isRobot
    ? "text-accent"
    : light
      ? "text-slate"
      : "text-white/45"
  const timeClass = light ? "text-slate/50" : "text-white/30"
  const replayClass = speaking
    ? "bg-accent text-white"
    : light
      ? "bg-ink/5 text-slate hover:bg-accent/15 hover:text-accent"
      : "bg-white/10 text-white/55 hover:bg-accent/30 hover:text-white"
  const bubbleClass = isRobot
    ? light
      ? "border border-accent/25 bg-accent/[0.07] text-ink"
      : "border border-accent/25 bg-accent/10 text-white/90"
    : light
      ? "bg-mist text-ink"
      : "bg-white/10 text-white/85"
  const pendingClass = light ? "text-slate/50" : "text-white/35"

  return (
    <div className={`flex flex-col gap-1 ${isRobot ? "items-start" : "items-start"}`}>
      <div className="flex items-center gap-1.5">
        <span className={`text-[11px] font-bold ${roleNameClass}`}>
          {roleLabel}
        </span>
        {isRobot && <AiBadge size="sm" />}
        <span className={`text-[10px] ${timeClass}`}>{formatTime(message.createdDate)}</span>
        {isRobot && onReplay && (
          <button
            type="button"
            onClick={() => onReplay(message)}
            title={t("readReplyTitle")}
            aria-label={t("readReplyTitle")}
            className={`ml-0.5 flex h-5 w-5 items-center justify-center rounded-full text-[10px] transition-colors ${replayClass}`}
          >
            {speaking ? "🔊" : "▶"}
          </button>
        )}
      </div>
      <p
        className={`max-w-[92%] whitespace-pre-wrap break-words px-3 py-2 text-[13px] leading-relaxed ${bubbleClass}`}
      >
        {content}
        {message.pending && <span className={`ml-1 text-[10px] ${pendingClass}`}>{t("sending")}</span>}
      </p>
    </div>
  )
}

export function LiveChat({
  messages,
  onSend,
  disabled,
  variant = "dark",
}: {
  messages: LiveMessage[]
  onSend: (content: string) => Promise<void>
  disabled?: boolean
  /** dark=原深色直播侧栏；light=淘宝风格白色“聊天互动”卡片 */
  variant?: "dark" | "light"
}) {
  const light = variant === "light"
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

  const rootClass = light
    ? "flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_18px_42px_-28px_rgba(15,22,30,0.45)]"
    : "flex h-full min-h-0 flex-col bg-[#15181f]"
  const headerClass = light
    ? "flex items-center justify-between border-b border-line bg-white px-4 py-3"
    : "flex items-center justify-between border-b border-white/10 px-4 py-2.5"
  const titleClass = light ? "text-[14px] font-black tracking-wide text-ink" : "text-[13px] font-bold text-white"
  const countClass = light ? "text-[10px] text-slate/60" : "text-[10px] text-white/40"
  const voiceBtnClass = speech.enabled
    ? "border-accent/50 bg-accent/15 text-accent"
    : light
      ? "border-line bg-white text-slate hover:border-accent/50 hover:text-accent"
      : "border-white/15 bg-white/5 text-white/55 hover:text-white"
  const emptyClass = light ? "pt-8 text-center text-xs text-slate/50" : "pt-8 text-center text-xs text-white/35"
  const formClass = light ? "border-t border-line bg-white p-3" : "border-t border-white/10 p-3"
  const textareaClass = light
    ? "max-h-24 min-h-[40px] flex-1 resize-none rounded-xl border border-line bg-mist/70 px-3 py-2 text-[13px] text-ink placeholder:text-slate/50 focus:border-accent focus:bg-white focus:outline-none disabled:opacity-50"
    : "max-h-24 min-h-[40px] flex-1 resize-none border border-white/15 bg-white/5 px-3 py-2 text-[13px] text-white placeholder:text-white/30 focus:border-accent focus:outline-none disabled:opacity-50"

  return (
    <div className={rootClass}>
      <div className={headerClass}>
        <h3 className={`flex items-center gap-1.5 ${titleClass}`}>
          {light && (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/10 text-accent" aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-3.5 w-3.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm3.75 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm3.75 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM21 12c0 4.556-4.03 8.25-9 8.25a9.76 9.76 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
              </svg>
            </span>
          )}
          {t("chatTitle")}
        </h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => speech.toggle()}
            title={speech.enabled ? t("voiceOnTitle") : t("voiceOffTitle")}
            aria-pressed={speech.enabled}
            className={`flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold transition-colors ${voiceBtnClass}`}
          >
            <span>{speech.enabled ? "🔊" : "🔇"}</span>
            <span>{speech.enabled ? t("voiceOnLabel") : t("voiceOffLabel")}</span>
          </button>
          <span className={countClass}>{t("messageCount", { n: messages.length })}</span>
        </div>
      </div>

      <div ref={scrollRef} className="live-chat-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {messages.length === 0 && (
          <p className={emptyClass}>{t("chatEmpty")}</p>
        )}
        {messages.map((m) => (
          <MessageBubble
            key={m.clientTempId ?? m.liveMessageId}
            message={m}
            light={light}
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

      <form onSubmit={handleSubmit} className={formClass}>
        {error && <p className="mb-2 text-[11px] text-red-500">{error}</p>}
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
            className={textareaClass}
          />
          <button
            type="submit"
            disabled={disabled || sending || !draft.trim()}
            data-live-track="live_chat_send"
            className="h-10 shrink-0 rounded-xl bg-accent px-4 text-[13px] font-bold text-white transition-colors hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("send")}
          </button>
        </div>
      </form>
    </div>
  )
}
