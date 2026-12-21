import { useCallback, useEffect, useState } from 'react'
import {
  fetchCatalog,
  loadCachedCatalog,
  saveCachedCatalog,
  type ModelCatalog,
} from '../lib/modelCatalog'
import type { Settings } from '../lib/settings'

/** 管理後台的模型清單:一掛載就抓各家最新的,期間先顯示上次抓到的 */
export function useModelCatalog(settings: Settings) {
  const [catalog, setCatalog] = useState<ModelCatalog>(loadCachedCatalog)
  const [loading, setLoading] = useState(true)
  /** 每按一次「重新抓取」加一,觸發下面的 effect */
  const [round, setRound] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    void fetchCatalog(settings, loadCachedCatalog(), abort.signal).then((next) => {
      if (abort.signal.aborted) return
      saveCachedCatalog(next)
      setCatalog(next)
      setLoading(false)
    })
    return () => abort.abort()
  }, [settings, round])

  const refresh = useCallback(() => {
    setLoading(true)
    setRound((n) => n + 1)
  }, [])

  return { catalog, loading, refresh }
}
