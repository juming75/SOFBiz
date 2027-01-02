"use client"

/**
 * 经营类目多选器：选项来自 config.categoryPresets（首批 6 类），
 * 同时兼容详情中存在但不在预置列表内的已选类目（以只读勾选项保留）。
 * 输出 {code,name} 数组，由父组件序列化为 categoryCodes/categoryNames 逗号串。
 */

import { useMemo } from "react"
import type { OnbCategoryPreset } from "../types"

export interface SelectedCategory {
  code: string
  name: string
}

export function CategoryPicker({
  presets,
  selected,
  onChange,
  disabled = false,
}: {
  presets: OnbCategoryPreset[]
  selected: SelectedCategory[]
  onChange: (next: SelectedCategory[]) => void
  disabled?: boolean
}) {
  const options = useMemo<SelectedCategory[]>(() => {
    const presetOptions = presets.map((preset) => ({
      code: preset.code,
      name: preset.categoryName ?? preset.name ?? preset.code,
    }))
    const known = new Set(presetOptions.map((item) => item.code))
    const extra = selected.filter((item) => !known.has(item.code))
    return [...presetOptions, ...extra]
  }, [presets, selected])

  const selectedCodes = useMemo(() => new Set(selected.map((item) => item.code)), [selected])

  const toggle = (option: SelectedCategory) => {
    if (disabled) return
    if (selectedCodes.has(option.code)) {
      onChange(selected.filter((item) => item.code !== option.code))
    } else {
      onChange([...selected, option])
    }
  }

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {options.map((option) => {
        const checked = selectedCodes.has(option.code)
        return (
          <label
            key={option.code}
            className={`flex cursor-pointer items-start gap-3 border px-4 py-3 text-sm transition-colors ${
              checked
                ? "border-ink bg-mist font-semibold text-ink"
                : "border-line bg-white text-slate hover:border-ink/50"
            } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#1c5d99]"
              checked={checked}
              disabled={disabled}
              onChange={() => toggle(option)}
            />
            <span>
              <span className="block">{option.name}</span>
              <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-slate/70">
                {option.code}
              </span>
            </span>
          </label>
        )
      })}
    </div>
  )
}
