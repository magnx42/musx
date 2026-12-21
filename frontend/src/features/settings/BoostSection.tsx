import { BOOST_MAX_DB, BOOST_WARN_DB } from '@/audio/equalizer'
import { t } from '@/lib/i18n'
import { useEqualizer } from '@/stores/equalizer'

/** Réglages : booster de volume (D-068), propre à l'appareil comme l'égaliseur. */
export function BoostSection() {
  const boost = useEqualizer((s) => s.boostDb)
  const setBoost = useEqualizer((s) => s.setBoost)
  const label = boost ? `+${String(boost)} dB` : t('Désactivé', 'Off')
  return (
    <section
      aria-labelledby="boost-title"
      className="glass space-y-4 rounded-[var(--radius-card)] p-5 md:p-6"
    >
      <div>
        <h2 id="boost-title" className="text-lg font-semibold">
          {t('Booster de volume', 'Volume boost')}
        </h2>
        <p className="mt-0.5 text-sm text-[var(--color-fg-muted)]">
          {t(
            'Si le son reste trop faible même avec le téléphone à fond. Propre à cet appareil.',
            'If the sound is still too quiet with your phone turned all the way up. Saved on this device only.',
          )}
        </p>
      </div>
      <label className="block">
        <span className="mb-1.5 flex items-center justify-between text-sm">
          <span>{t('Gain supplémentaire', 'Extra gain')}</span>
          <span className="font-mono tabular-nums">{label}</span>
        </span>
        <input
          type="range"
          min={0}
          max={BOOST_MAX_DB}
          step={1}
          value={boost}
          aria-valuetext={label}
          onChange={(e) => {
            setBoost(Number(e.target.value))
          }}
          className="seek h-11 w-full"
          style={{ ['--progress' as string]: `${String((boost / BOOST_MAX_DB) * 100)}%` }}
        />
      </label>
      <p className="text-sm text-[var(--color-fg-muted)]" aria-live="polite">
        {boost > BOOST_WARN_DB
          ? t(
              'Au-delà de +6 dB, les passages les plus forts sont compressés pour ne jamais saturer : le son gagne en volume mais perd un peu de relief.',
              'Above +6 dB, the loudest parts are compressed so they never distort: louder, but with a little less punch.',
            )
          : t(
              'Un limiteur empêche toute saturation : monte progressivement jusqu’au volume qui te convient.',
              'A limiter prevents any distortion: turn it up step by step until it sounds right.',
            )}
      </p>
    </section>
  )
}
