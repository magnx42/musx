/**
 * Déclenchement d'une action à un instant de l'horloge audio.
 *
 * Principal : `ConstantSourceNode` muet arrêté à l'instant voulu (`onended`), donc cadencé par le
 * thread audio, qui continue écran verrouillé (spike S1 : 1 ms de retard sous WebKit). Secours :
 * `setTimeout`, si `onended` n'arrivait pas. Le premier des deux gagne, l'autre est annulé.
 */

export interface Scheduled {
  cancel: () => void
}

export function scheduleAt(
  context: AudioContext,
  when: number,
  callback: (lateBy: number) => void,
): Scheduled {
  let done = false
  const source = context.createConstantSource()
  const sink = context.createGain()
  sink.gain.value = 0
  source.connect(sink).connect(context.destination)

  const fire = () => {
    if (done) return
    done = true
    cleanup()
    callback(Math.max(0, context.currentTime - when))
  }

  const delayMs = Math.max(0, (when - context.currentTime) * 1000)
  // Le secours arrive un peu après : il ne sert que si l'horloge audio n'a rien déclenché.
  const timer = window.setTimeout(fire, delayMs + 250)

  function cleanup() {
    window.clearTimeout(timer)
    source.onended = null
    try {
      source.stop()
    } catch {
      // déjà arrêté
    }
    source.disconnect()
    sink.disconnect()
  }

  source.onended = fire
  source.start()
  source.stop(Math.max(when, context.currentTime))

  return {
    cancel: () => {
      if (done) return
      done = true
      cleanup()
    },
  }
}
