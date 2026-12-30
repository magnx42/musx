import { describe, expect, it } from 'vitest'

import { hintHidden, installTarget } from './install'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.3 Mobile/15E148 Safari/604.1'
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.3 Safari/605.1.15'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const browser = { standalone: false, touchPoints: 5 }

describe('installTarget', () => {
  it('distingue Safari, les autres navigateurs iOS et Android', () => {
    expect(installTarget(IPHONE, browser)).toBe('safari')
    expect(installTarget(IPHONE.replace('Version/26.3', 'CriOS/140.0'), browser)).toBe('ios-other')
    expect(installTarget(IPHONE.replace('26.3', '18.6'), browser)).toBe('safari-old')
    expect(installTarget(ANDROID, browser)).toBe('android')
  })

  it('reconnaît un iPad, mais pas un Mac', () => {
    expect(installTarget(MAC, browser)).toBe('safari')
    expect(installTarget(MAC, { standalone: false, touchPoints: 0 })).toBeNull()
  })

  it('rien à proposer si musX est déjà ouverte depuis son icône', () => {
    expect(installTarget(IPHONE, { standalone: true, touchPoints: 5 })).toBeNull()
  })
})

describe('hintHidden', () => {
  it('« plus tard » expire, « ne plus afficher » jamais', () => {
    expect(hintHidden(null, 100)).toBe(false)
    expect(hintHidden('200', 100)).toBe(true)
    expect(hintHidden('200', 300)).toBe(false)
    expect(hintHidden('never', 300)).toBe(true)
  })
})
