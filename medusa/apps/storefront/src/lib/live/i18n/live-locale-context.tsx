"use client"

/**
 * 直播域语言 Context：在直播间页面根部注入，控制 UI/字幕/弹幕文案语种。
 * 解析优先级见 locale.ts resolveLiveLocale：手动 localStorage > URL ?lang > 浏览器 > zh-CN。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import {
  LIVE_LOCALE_STORAGE_KEY,
  isRtlLiveLocale,
  parseLiveLocale,
  readStoredLocale,
  resolveLiveLocale,
  writeStoredLocale,
  type LiveLocale,
  type LiveLocaleMode,
} from "./locale"
import { translate, type LiveI18nKey, type TranslateVars } from "./dictionaries"

interface LiveLocaleContextValue {
  locale: LiveLocale
  /** auto = 未手动覆盖（跟随 URL/浏览器）；显式语种 = 用户手动选择 */
  mode: LiveLocaleMode
  /** 切换语种；传 "auto" 清除手动偏好并按优先级重新解析 */
  setLocaleMode: (mode: LiveLocaleMode) => void
  t: (key: LiveI18nKey | string, vars?: TranslateVars) => string
}

const defaultContext: LiveLocaleContextValue = {
  locale: "zh-CN",
  mode: "auto",
  setLocaleMode: () => undefined,
  t: (key, vars) => translate("zh-CN", key, vars),
}

const LiveLocaleContext = createContext<LiveLocaleContextValue>(defaultContext)

export function LiveLocaleProvider({
  urlLang,
  children,
}: {
  /** 服务端从页面 searchParams 读到的 ?lang（保证 SSR/首屏与 URL 一致，无 hydration 漂移） */
  urlLang?: string | null
  children: ReactNode
}) {
  // 首屏以 URL 语种为准（服务端传入，服务端/客户端首次渲染一致），挂载后再应用 localStorage/浏览器
  const [locale, setLocale] = useState<LiveLocale>(
    () => parseLiveLocale(urlLang) ?? "zh-CN"
  )
  const [mode, setMode] = useState<LiveLocaleMode>("auto")

  // 同步 <html> 的 lang/dir：阿拉伯语等 RTL 语种需要整文档方向（含 Drawer/Toast 等 portal）。
  // 离开直播间时还原进入前的 html 属性，避免影响其它商城页面。
  useEffect(() => {
    if (typeof document === "undefined") return
    const html = document.documentElement
    const prevLang = html.getAttribute("lang")
    const prevDir = html.getAttribute("dir")
    html.setAttribute("lang", locale)
    html.setAttribute("dir", isRtlLiveLocale(locale) ? "rtl" : "ltr")
    return () => {
      if (prevLang === null) html.removeAttribute("lang")
      else html.setAttribute("lang", prevLang)
      if (prevDir === null) html.removeAttribute("dir")
      else html.setAttribute("dir", prevDir)
    }
  }, [locale])

  useEffect(() => {
    const stored = readStoredLocale()
    if (stored) {
      setLocale(stored)
      setMode(stored)
      return
    }
    setMode("auto")
    setLocale(resolveLiveLocale({ urlLang }))
    // 仅在挂载与 URL lang 变化时重新解析；storage 事件跨标签页同步见下
  }, [urlLang])

  // 跨标签页同步手动语言选择
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== LIVE_LOCALE_STORAGE_KEY) return
      const stored = parseLiveLocale(event.newValue)
      if (stored) {
        setLocale(stored)
        setMode(stored)
      } else {
        setMode("auto")
        setLocale(resolveLiveLocale({ urlLang }))
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [urlLang])

  const setLocaleMode = useCallback(
    (next: LiveLocaleMode) => {
      if (next === "auto") {
        writeStoredLocale(null)
        setMode("auto")
        setLocale(resolveLiveLocale({ urlLang }))
        return
      }
      writeStoredLocale(next)
      setMode(next)
      setLocale(next)
    },
    [urlLang]
  )

  const t = useCallback(
    (key: LiveI18nKey | string, vars?: TranslateVars) => translate(locale, key, vars),
    [locale]
  )

  const value = useMemo<LiveLocaleContextValue>(
    () => ({ locale, mode, setLocaleMode, t }),
    [locale, mode, setLocaleMode, t]
  )

  return <LiveLocaleContext.Provider value={value}>{children}</LiveLocaleContext.Provider>
}

export function useLiveLocale(): LiveLocaleContextValue {
  return useContext(LiveLocaleContext)
}
