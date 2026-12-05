import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'

import { useToasts, type ToastTone } from '@/stores/toasts'
import { t } from '@/lib/i18n'

const ICON: Record<ToastTone, typeof Info> = { info: Info, success: CircleCheck, error: CircleAlert }
const TONE: Record<ToastTone, string> = {
  info: 'text-[var(--color-fg-muted)]',
  success: 'text-emerald-300',
  error: 'text-[var(--color-danger)]',
}

export function Toaster() {
  const toasts = useToasts((s) => s.toasts)
  const dismiss = useToasts((s) => s.dismiss)
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 top-[max(env(safe-area-inset-top),0.75rem)] z-50 flex flex-col items-center gap-2 md:top-auto md:right-6 md:bottom-24 md:left-auto md:items-end"
    >
      {toasts.map((item) => {
        const Icon = ICON[item.tone]
        return (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : 'status'}
            className="glass toast-in pointer-events-auto flex max-w-sm items-center gap-3 rounded-2xl py-2 pr-2 pl-4 text-sm shadow-xl shadow-black/40"
          >
            <Icon aria-hidden="true" className={`size-4 shrink-0 ${TONE[item.tone]}`} />
            <span className="min-w-0 flex-1">{item.message}</span>
            <button
              type="button"
              aria-label={t('Fermer', 'Close')}
              onClick={() => {
                dismiss(item.id)
              }}
              className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--color-fg-muted)] hover:bg-white/10"
            >
              <X className="size-4" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
