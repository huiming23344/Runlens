import { useState } from 'react'

// Store opaque IDs only. Demo and real sessions never share saved selections.
export function useFavorites(demo: boolean) {
  const storage = demo ? 'runlens.demo.stars' : 'runlens.stars'
  const [saved, set] = useState<Record<string, string[]>>(() => {
    const read = (key: string) => {
      try {
        const data = JSON.parse(localStorage.getItem(key) ?? '[]')
        return Array.isArray(data) ? data.filter((id) => typeof id === 'string') : []
      } catch {
        return []
      }
    }
    return { 'runlens.demo.stars': read('runlens.demo.stars'), 'runlens.stars': read('runlens.stars') }
  })
  const [temporary, warn] = useState(false)
  const favorites = saved[storage]
  function change(ids: string[]) {
    try {
      if (ids.length) localStorage.setItem(storage, JSON.stringify(ids))
      else localStorage.removeItem(storage)
      warn(false)
    } catch {
      warn(true)
    }
    set((previous) => ({ ...previous, [storage]: ids }))
  }
  return {
    favorites,
    temporary,
    clear: () => change([]),
    toggle: (key: string) =>
      change(favorites.includes(key) ? favorites.filter((id) => id !== key) : [key, ...favorites]),
  }
}
export const favoriteKey = (session: string, turn: string) => JSON.stringify([session, turn])
