import { useEffect } from 'react'

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Snow and lights hold still while Hive is not the window in use, so an idle Hive costs nothing. */
export function useHolidayRest() {
  useEffect(() => {
    const root = document.documentElement
    const set = () => root.classList.toggle('holiday-rest', document.hidden || !document.hasFocus())
    set()
    window.addEventListener('focus', set)
    window.addEventListener('blur', set)
    document.addEventListener('visibilitychange', set)
    return () => {
      root.classList.remove('holiday-rest')
      window.removeEventListener('focus', set)
      window.removeEventListener('blur', set)
      document.removeEventListener('visibilitychange', set)
    }
  }, [])
}
