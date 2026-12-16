import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'

import { locale, t } from '@/lib/i18n'
import { useWrapped } from '@/lib/queries'
import { retroSeason } from '@/features/wrapped/season'

/** Minimum d'écoutes pour proposer la rétro : en dessous, elle serait vide. */
const MIN_PLAYS = 10

function Banner({ year }: { year: number }) {
  const wrapped = useWrapped(year)
  const plays = wrapped.data?.plays ?? 0
  if (plays < MIN_PLAYS) return null
  return (
    <Link
      to="/retro"
      className="press focus-card group rise-in relative block overflow-hidden rounded-[var(--radius-card)] p-6 shadow-2xl shadow-black/40 md:p-8"
      style={{
        background:
          'radial-gradient(circle at 85% 30%, oklch(0.58 0.24 335 / 0.9), transparent 55%), radial-gradient(circle at 10% 90%, oklch(0.42 0.17 300), transparent 60%), #0b0820',
      }}
    >
      {/* Sillons d'un vinyle qui dépasse du bord : la rétro, c'est un disque de l'année. */}
      <span
        aria-hidden="true"
        className="absolute top-1/2 -right-16 size-64 -translate-y-1/2 rounded-full opacity-70 transition-transform duration-700 group-hover:rotate-45 md:-right-10 md:size-80"
        style={{
          background:
            'radial-gradient(circle, oklch(0.7 0.22 336) 0 17%, #06040f 17.5% 19%, transparent 19.5%), repeating-radial-gradient(circle, #0d0d12 0 1.5px, #1d1c26 2px 3px)',
        }}
      />
      <span className="relative block max-w-[62%]">
        <span className="block text-xs font-semibold tracking-[0.22em] text-[var(--color-pink-300)] uppercase">
          {t('Ta rétro est prête', 'Your rewind is ready')}
        </span>
        <span className="display mt-2 block text-5xl leading-none md:text-7xl">{year}</span>
        <span className="mt-3 block text-sm text-white/80">
          {t(
            `${plays.toLocaleString(locale())} écoutes, mixées en une story.`,
            `${plays.toLocaleString(locale())} plays, mixed into a story.`,
          )}
        </span>
        <span className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-[#0b0820] transition-transform duration-150 group-active:scale-[0.97]">
          {t('Voir ma rétro', 'See my rewind')}
          <ArrowRight aria-hidden="true" className="size-4" />
        </span>
      </span>
    </Link>
  )
}

/** Accueil : la carte de la rétro, en saison seulement. */
export function WrappedBanner() {
  const year = retroSeason()
  return year === null ? null : <Banner year={year} />
}
