"use client"

/**
 * 直播间紧凑语言切换器：自动 + 已注册语种（中/EN/FR/RU）。
 * data-live-locale-switch 与 data-locale-option 供 CDP 自动化验收定位。
 */
import { useLiveLocale } from "@/lib/live/i18n/live-locale-context"
import {
  LIVE_LOCALES,
  LIVE_LOCALE_NATIVE_NAMES,
  LIVE_LOCALE_SHORT_LABELS,
  type LiveLocaleMode,
} from "@/lib/live/i18n/locale"

export function LiveLanguageSwitcher() {
  const { mode, setLocaleMode, t } = useLiveLocale()
  const options: Array<{ mode: LiveLocaleMode; label: string; title: string }> = [
    { mode: "auto", label: "AUTO", title: t("languageAuto") },
    ...LIVE_LOCALES.map((locale) => ({
      mode: locale as LiveLocaleMode,
      label: LIVE_LOCALE_SHORT_LABELS[locale],
      title: LIVE_LOCALE_NATIVE_NAMES[locale],
    })),
  ]
  return (
    <div
      className="flex shrink-0 items-center overflow-hidden rounded-full border border-white/20 text-[10px] font-bold"
      role="group"
      aria-label={t("languageSwitchLabel")}
      data-live-locale-switch="true"
    >
      {options.map((option) => {
        const active = mode === option.mode
        return (
          <button
            key={option.mode}
            type="button"
            data-locale-option={option.mode}
            aria-pressed={active}
            title={option.title}
            onClick={() => setLocaleMode(option.mode)}
            className={`h-6 min-w-7 px-1.5 leading-none transition-colors ${
              active
                ? "bg-accent text-white"
                : "bg-white/5 text-white/60 hover:bg-white/15 hover:text-white"
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
