import type { TransitionMode } from '@/audio/transition'
import { useMe } from '@/features/auth/auth'
import { usePlayer } from '@/stores/player'

import { OfflineSection } from '@/features/offline/Offline'

import { BoostSection } from './BoostSection'
import { EqualizerSection } from './EqualizerSection'
import { PasswordSection } from './PasswordSection'
import { PrivacySection } from './PrivacySection'
import { ProfileSection } from './ProfileSection'
import { t } from '@/lib/i18n'

function modes(): { value: TransitionMode; label: string; description: string }[] {
  return [
    {
      value: 'automix',
      label: 'Automix',
      description: t(
        'Transitions façon DJ, calées sur le tempo et les phrases musicales. Un morceau pas encore analysé enchaîne en crossfade.',
        'DJ-style transitions, locked to the tempo and musical phrases. A track that is not analysed yet blends with a crossfade.',
      ),
    },
    {
      value: 'crossfade',
      label: 'Crossfade',
      description: t(
        'Fondu à puissance constante entre deux morceaux, sans creux de volume.',
        'Constant-power fade between two tracks, with no dip in volume.',
      ),
    },
    {
      value: 'gapless',
      label: 'Gapless',
      description: t(
        'Aucun blanc : le morceau suivant démarre là où le son du précédent s’arrête.',
        'No silence: the next track starts right where the previous one’s sound stops.',
      ),
    },
  ]
}

function shortcuts(): [string, string][] {
  return [
    [t('Espace', 'Space'), t('Lecture / pause', 'Play / pause')],
    ['← →', t('Reculer / avancer de 5 s (Maj : 30 s)', 'Back / forward 5 s (Shift: 30 s)')],
    ['↑ ↓', t('Volume', 'Volume')],
    ['M', t('Couper le son', 'Mute')],
    ['N / P', t('Suivant / précédent', 'Next / previous')],
    ['S', t('Aléatoire', 'Shuffle')],
    ['R', t('Répétition', 'Repeat')],
    ['F', t('Lecteur plein écran', 'Fullscreen player')],
  ]
}

export function SettingsPage() {
  const settings = usePlayer((s) => s.settings)
  const update = usePlayer((s) => s.updateSettings)
  const me = useMe()

  return (
    <section className="max-w-2xl space-y-6">
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">{t('Réglages', 'Settings')}</h1>

      <ProfileSection />
      <PasswordSection />
      <PrivacySection />
      <OfflineSection />

      <fieldset className="glass space-y-3 rounded-[var(--radius-card)] p-5 md:p-6">
        <legend className="sr-only">
          {t('Transitions entre les morceaux', 'Transitions between tracks')}
        </legend>
        <h2 className="text-lg font-semibold">{t('Transitions', 'Transitions')}</h2>
        {modes().map((mode) => (
          <label
            key={mode.value}
            className={`flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors ${
              settings.mode === mode.value
                ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10'
                : 'border-[var(--color-line)] hover:bg-white/5'
            }`}
          >
            <input
              type="radio"
              name="transition-mode"
              value={mode.value}
              checked={settings.mode === mode.value}
              onChange={() => {
                update({ mode: mode.value })
              }}
              className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]"
            />
            <span>
              <span className="block font-medium">{mode.label}</span>
              <span className="mt-0.5 block text-sm text-[var(--color-fg-muted)]">{mode.description}</span>
            </span>
          </label>
        ))}

        <label className="block pt-2">
          <span className="flex justify-between text-sm">
            <span>{t('Durée du crossfade', 'Crossfade length')}</span>
            <span className="font-mono tabular-nums">{settings.crossfadeSeconds} s</span>
          </span>
          <input
            type="range"
            min={1}
            max={12}
            step={1}
            value={settings.crossfadeSeconds}
            disabled={settings.mode === 'gapless'}
            onChange={(e) => {
              update({ crossfadeSeconds: Number(e.target.value) })
            }}
            className="seek h-11 w-full disabled:opacity-40"
            style={{ ['--progress' as string]: `${((settings.crossfadeSeconds - 1) / 11) * 100}%` }}
          />
        </label>

        <label className="block">
          <span className="flex justify-between text-sm">
            <span>{t('Durée maximale d’une transition', 'Maximum transition length')}</span>
            <span className="font-mono tabular-nums">{settings.maxTransitionSeconds} s</span>
          </span>
          <input
            type="range"
            min={4}
            max={24}
            step={1}
            value={settings.maxTransitionSeconds}
            disabled={settings.mode === 'gapless'}
            onChange={(e) => {
              update({ maxTransitionSeconds: Number(e.target.value) })
            }}
            className="seek h-11 w-full disabled:opacity-40"
            style={{ ['--progress' as string]: `${((settings.maxTransitionSeconds - 4) / 20) * 100}%` }}
          />
        </label>

        <label className="flex items-start gap-3 pt-2 text-sm">
          <input
            type="checkbox"
            checked={settings.autoplay !== false}
            onChange={(e) => {
              update({ autoplay: e.target.checked })
            }}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]"
          />
          <span>
            {t('Continuer avec des sons similaires', 'Keep going with similar sounds')}
            <span className="block text-[var(--color-fg-muted)]">
              {t(
                'À la fin d’une playlist, d’un album, des Favoris ou d’un mix, la musique continue avec des sons du même style (tirés de plusieurs de ses morceaux), enchaînés par l’automix.',
                'When a playlist, album, Favorites or mix ends, the music keeps going with sounds in the same style (drawn from several of its tracks), blended by the automix.',
              )}
            </span>
          </span>
        </label>

        <label className="flex items-start gap-3 pt-2 text-sm">
          <input
            type="checkbox"
            checked={settings.normalize !== false}
            onChange={(e) => {
              update({ normalize: e.target.checked })
            }}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]"
          />
          <span>
            {t('Même volume pour tous les sons', 'Same volume for every track')}
            <span className="block text-[var(--color-fg-muted)]">
              {t(
                'Les morceaux trop forts sont un peu baissés pour qu’aucun ne saute aux oreilles, surtout pendant les enchaînements. Décoché : chaque son garde le volume de son enregistrement, plus fort pour les sons récents (comme Apple Music par défaut).',
                'Overly loud tracks are turned down a little so none jumps out, especially during transitions. Unchecked: each track keeps its recording’s level, louder for recent music (like Apple Music by default).',
              )}
            </span>
          </span>
        </label>

        <label className="flex items-start gap-3 pt-2 text-sm">
          <input
            type="checkbox"
            checked={settings.reorderForMix}
            disabled
            onChange={(e) => {
              update({ reorderForMix: e.target.checked })
            }}
            className="mt-0.5 size-5 shrink-0 accent-[var(--color-accent)]"
          />
          <span className="text-[var(--color-fg-muted)]">
            {t(
              'Réordonner la file pour mieux mixer (arrive avec l’automix). Une playlist n’est jamais réordonnée sans ton accord.',
              'Reorder the queue for better mixing (coming with the automix). A playlist is never reordered without your consent.',
            )}
          </span>
        </label>
      </fieldset>

      <BoostSection />
      <EqualizerSection />

      <section className="glass hidden rounded-[var(--radius-card)] p-5 md:block md:p-6">
        <h2 className="mb-3 text-lg font-semibold">{t('Raccourcis clavier', 'Keyboard shortcuts')}</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {shortcuts().map(([key, label]) => (
            <div key={key} className="contents">
              <dt>
                <kbd className="rounded-lg border border-[var(--color-line)] bg-white/5 px-2 py-0.5 font-mono text-xs">
                  {key}
                </kbd>
              </dt>
              <dd className="text-[var(--color-fg-muted)]">{label}</dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="text-sm text-[var(--color-fg-muted)]">
        {t(`Connecté en tant que ${me.data?.username ?? ''}.`, `Signed in as ${me.data?.username ?? ''}.`)}
      </p>
    </section>
  )
}
