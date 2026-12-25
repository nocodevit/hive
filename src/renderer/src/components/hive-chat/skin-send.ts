import { useEffect, useState, type ComponentType } from 'react'
import { PumpkinSend } from './PumpkinSend'
import { SucculentSend } from './SucculentSend'
import { GiftSend } from './GiftSend'
import { FireworkSend } from './FireworkSend'

type SendProps = { enabled: boolean; lit: boolean; onPress: () => void }

/** Skins with their own Send; `ms`: how long its animation stays up after a message goes. */
export const SKIN_SEND: Record<string, { Send: ComponentType<SendProps>; ms: number } | undefined> = {
  halloween: { Send: PumpkinSend, ms: 600 },
  botanic: { Send: SucculentSend, ms: 950 },
  christmas: { Send: GiftSend, ms: 900 },
  'new-year': { Send: FireworkSend, ms: 900 },
  'new-year-blue': { Send: FireworkSend, ms: 900 }
}

/** The skin that is on now ('' for the default one); follows the html data-palette attribute. */
export function useSkin(): string {
  const read = () => document.documentElement.dataset.palette || ''
  const [skin, setSkin] = useState(read)
  useEffect(() => {
    const mo = new MutationObserver(() => setSkin(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette'] })
    return () => mo.disconnect()
  }, [])
  return skin
}
