/**
 * AI 服務的暫時性錯誤(流量限制、過載、網路瞬斷)自動重試。
 * 一次送多張、多筆並行時偶爾會撞到限流,重試一下通常就過,不必讓使用者手動再按。
 */

const TRANSIENT =
  /\b(408|429|500|502|503|504)\b|overload|unavailable|resource_exhausted|rate.?limit|timeout|timed out|network|failed to fetch|load failed/i

export function isTransientError(message: string): boolean {
  return TRANSIENT.test(message)
}

/** 第 n 次重試前等多久(毫秒);用完就不再重試 */
export const RETRY_DELAYS = [1500, 4000]

/** 可被取消的等待;取消時提早結束(不丟錯,由呼叫端自行檢查 signal) */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    signal?.addEventListener('abort', done)
  })
}

/** 執行 fn;遇到暫時性錯誤就等一下再試,最多重試 RETRY_DELAYS.length 次 */
export async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (signal?.aborted || attempt >= RETRY_DELAYS.length || !isTransientError(message)) {
        throw err
      }
      await sleep(RETRY_DELAYS[attempt], signal)
      if (signal?.aborted) throw err
    }
  }
}

/**
 * 限制同時執行的數量。和一次性的工作池不同,這個可以隨時加入新工作 ——
 * 使用者邊拍照、照片邊送去辨識時用。
 */
export function createLimiter(limit: number) {
  let active = 0
  const queue: (() => void)[] = []
  const next = () => {
    if (active >= limit) return
    const run = queue.shift()
    if (!run) return
    active++
    run()
  }
  return function run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--
            next()
          })
      })
      next()
    })
  }
}
