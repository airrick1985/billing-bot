import { useState } from 'react'
import type { MergeChoices, MergePlan } from '../lib/exportExcel'
import Icon from './Icon'

type Props = {
  plan: MergePlan
  onConfirm: (choices: MergeChoices) => void
  onCancel: () => void
}

export default function MergeDialog({ plan, onConfirm, onCancel }: Props) {
  const [duplicateAction, setDuplicateAction] = useState<MergeChoices['duplicateAction']>('skip')
  const [monthAction, setMonthAction] = useState<MergeChoices['monthAction']>('merge')

  const hasDuplicates = plan.duplicates.length > 0
  const needsMonthDecision = plan.monthSheetExists
  const nothingToDecide = !hasDuplicates && !needsMonthDecision

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="ui-anim-fade absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={onCancel} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="附加到既有 Excel"
        className="ui-dialog pb-safe relative max-h-[92svh] w-full max-w-lg overflow-y-auto px-5 pt-5 sm:pb-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-[17px] font-semibold tracking-tight">附加到既有 Excel</h3>
            <p className="mt-0.5 break-all text-[13px] text-[var(--ui-ink-2)]">目標檔:{plan.filename}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="關閉"
            className="ui-btn ui-btn-ghost h-8 w-8 shrink-0 rounded-full p-0 text-[var(--ui-ink-2)]"
          >
            <Icon name="xmark" size={16} />
          </button>
        </div>

        <div className="ui-note mt-4 px-3.5 py-2.5 text-[13px]">
          即將寫入 <b>{plan.newRows.length}</b> 列到「總表」
          {plan.monthSheetName && <>與「{plan.monthSheetName}」</>}。
        </div>

        {needsMonthDecision && (
          <section className="mt-5">
            <h4 className="text-[14px] font-semibold">月份分頁已經存在</h4>
            <p className="mt-0.5 text-[13px] text-[var(--ui-ink-2)]">
              「{plan.monthSheetName}」原本已有 {plan.existingMonthRowCount} 列,要如何處理?
            </p>
            <div className="mt-2 space-y-2">
              <ChoiceRow
                name="month"
                value="merge"
                checked={monthAction === 'merge'}
                onChange={() => setMonthAction('merge')}
                label="合併(推薦)"
                desc="保留原有列,追加新列;重複發票號依下方規則處理"
              />
              <ChoiceRow
                name="month"
                value="overwrite"
                checked={monthAction === 'overwrite'}
                onChange={() => setMonthAction('overwrite')}
                label="覆蓋該 sheet"
                desc={`刪除原有 ${plan.existingMonthRowCount} 列,只保留這次辨識的 ${plan.newRows.length} 列`}
                danger
              />
            </div>
          </section>
        )}

        {hasDuplicates && (
          <section className="mt-5">
            <h4 className="text-[14px] font-semibold">
              發票號碼在總表已存在({plan.duplicates.length} 筆)
            </h4>
            <ul className="ui-note mt-2 max-h-32 space-y-1 overflow-y-auto p-2.5 text-xs">
              {plan.duplicates.map((d) => (
                <li key={d.invoiceNo} className="flex items-center justify-between gap-2">
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono">{d.invoiceNo}</code>
                  <span className="truncate text-[var(--ui-ink-2)]">
                    新:{d.newVendor} / 舊:{d.existingVendor}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-2 space-y-2">
              <ChoiceRow
                name="dup"
                value="skip"
                checked={duplicateAction === 'skip'}
                onChange={() => setDuplicateAction('skip')}
                label="全部跳過(推薦)"
                desc="保留檔案中原有的那列,這次重複的就不寫入"
              />
              <ChoiceRow
                name="dup"
                value="overwrite"
                checked={duplicateAction === 'overwrite'}
                onChange={() => setDuplicateAction('overwrite')}
                label="全部覆蓋"
                desc="以這次辨識的資料取代檔案中相同發票號的列"
                danger
              />
            </div>
          </section>
        )}

        {nothingToDecide && (
          <p className="ui-note ui-note-green mt-5 px-3.5 py-2.5 text-[14px] font-medium">
            沒有衝突,可以直接寫入。
          </p>
        )}

        <p className="mt-4 text-[12px] leading-snug text-[var(--ui-ink-2)]">
          瀏覽器無法直接寫回你電腦上的原檔,下載後請手動取代。檔名會維持「{plan.filename}」。
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="ui-btn ui-btn-lg flex-1 sm:flex-none">
            取消
          </button>
          <button
            type="button"
            onClick={() => onConfirm({ duplicateAction, monthAction })}
            className="ui-btn ui-btn-primary ui-btn-lg flex-1 sm:flex-none"
          >
            確認並下載
          </button>
        </div>
      </div>
    </div>
  )
}

function ChoiceRow({
  name,
  value,
  checked,
  onChange,
  label,
  desc,
  danger,
}: {
  name: string
  value: string
  checked: boolean
  onChange: () => void
  label: string
  desc: string
  danger?: boolean
}) {
  return (
    <label
      className={`ui-frame flex cursor-pointer items-start gap-2.5 p-3 text-sm transition ${
        checked
          ? danger
            ? 'border-[var(--ui-red)] bg-[var(--ui-red-soft)]'
            : 'border-[var(--ui-accent)] bg-[var(--ui-accent-soft)]'
          : 'bg-white hover:bg-[var(--ui-fill-2)]'
      }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="mt-0.5 h-4 w-4 accent-[var(--ui-accent)]"
      />
      <div>
        <div className="font-medium">{label}</div>
        <div className="text-xs text-[var(--ui-ink-2)]">{desc}</div>
      </div>
    </label>
  )
}
