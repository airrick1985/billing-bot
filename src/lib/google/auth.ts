/**
 * Google Identity Services(GIS)OAuth 整合。
 * - Access token 只存在記憶體,約 1 小時效期。續取一定要開 Google 視窗,而瀏覽器只在使用者
 *   點擊當下允許開窗,所以過期時不自動續取,改由畫面顯示「重新登入」按鈕(SessionExpired)。
 * - Client ID 來源:VITE_GOOGLE_CLIENT_ID 環境變數,或初次設定時存入 localStorage。
 */

const GSI_SRC = 'https://accounts.google.com/gsi/client'
const CLIENT_ID_KEY = 'billing-bot:google-client-id'

export const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
].join(' ')

export type GoogleUser = {
  email: string
  name: string
  picture: string
}

type TokenResponse = {
  access_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}

type TokenClient = {
  requestAccessToken: (opts?: { prompt?: string; login_hint?: string }) => void
}

type GsiOauth2 = {
  initTokenClient: (config: {
    client_id: string
    scope: string
    callback: (resp: TokenResponse) => void
    error_callback?: (err: { type?: string; message?: string }) => void
  }) => TokenClient
  revoke: (token: string, done?: () => void) => void
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GsiOauth2 } }
  }
}

export function getClientId(): string {
  return (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ||
    localStorage.getItem(CLIENT_ID_KEY)?.trim() ||
    ''
  )
}

export function saveClientId(id: string): void {
  localStorage.setItem(CLIENT_ID_KEY, id.trim())
}

let gsiPromise: Promise<GsiOauth2> | null = null

function loadGsi(): Promise<GsiOauth2> {
  if (gsiPromise) return gsiPromise
  gsiPromise = new Promise((resolve, reject) => {
    const existing = window.google?.accounts?.oauth2
    if (existing) return resolve(existing)
    const script = document.createElement('script')
    script.src = GSI_SRC
    script.async = true
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2
      if (oauth2) return resolve(oauth2)
      gsiPromise = null
      reject(new Error('Google 登入元件載入失敗'))
    }
    script.onerror = () => {
      gsiPromise = null
      reject(new Error('無法載入 Google 登入元件,請檢查網路'))
    }
    document.head.appendChild(script)
  })
  return gsiPromise
}

/** 登入元件是否已載入;未載入前不該讓使用者按登入(見 requestToken) */
export function isGoogleSignInReady(): boolean {
  return Boolean(window.google?.accounts?.oauth2)
}

/** 登入畫面出現時先載入元件,讓按下按鈕的當下就能直接開窗 */
export async function preloadGoogleSignIn(): Promise<void> {
  await loadGsi()
}

type Grant = { token: string; expiresAt: number }

/** 開 Google 視窗取得 token。必須在使用者點擊的當下同步呼叫,否則視窗會被瀏覽器擋下 */
async function requestToken(loginHint?: string): Promise<Grant> {
  const clientId = getClientId()
  if (!clientId) throw new Error('尚未設定 Google Client ID')
  // 已載入時不可 await:瀏覽器只允許在使用者點擊後的短時間內開視窗,
  // 若點擊後才下載元件,網路一慢彈出視窗就會被擋下。
  const oauth2 = window.google?.accounts?.oauth2 ?? (await loadGsi())
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPES,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google 授權失敗'))
          return
        }
        resolve({
          token: resp.access_token,
          // 提前 60 秒視為過期,避免請求途中失效
          expiresAt: Date.now() + (Number(resp.expires_in ?? 3600) - 60) * 1000,
        })
      },
      error_callback: (err) => {
        reject(new Error(describePopupError(err)))
      },
    })
    client.requestAccessToken({ prompt: '', ...(loginHint ? { login_hint: loginHint } : {}) })
  })
}

function describePopupError(err: { type?: string; message?: string }): string {
  if (err.type === 'popup_closed') return '登入視窗被關閉,請重試'
  if (err.type === 'popup_failed_to_open') {
    return '瀏覽器擋下了 Google 登入視窗。請再按一次;若仍被擋,請在瀏覽器設定允許本網站的「彈出式視窗」後重試'
  }
  return err.message || 'Google 登入失敗'
}

/* ---------- 登入階段 ---------- */

/** 目前登入的帳號與 token;null = 未登入。token 過期時 session 仍在,等使用者按「重新登入」 */
let session: { email: string; grant: Grant } | null = null
let expired = false
let expiryTimer: ReturnType<typeof setTimeout> | undefined
/** token 過期後才需要用到 token 的請求,先停在這裡,重新登入後一起放行 */
let waiters: { resolve: (token: string) => void; reject: (err: Error) => void }[] = []
const listeners = new Set<() => void>()

function setExpired(value: boolean): void {
  if (expired === value) return
  expired = value
  listeners.forEach((fn) => fn())
}

function startSession(email: string, grant: Grant): void {
  session = { email, grant }
  clearTimeout(expiryTimer)
  // 時間一到就顯示按鈕,不必等使用者按了什麼才發現過期
  expiryTimer = setTimeout(() => setExpired(true), grant.expiresAt - Date.now())
  setExpired(false)
  const ready = waiters
  waiters = []
  ready.forEach((w) => w.resolve(grant.token))
}

/** 給 useSyncExternalStore:登入是否已過期、等待重新登入 */
export function subscribeSessionExpired(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export function isSessionExpired(): boolean {
  return expired
}

/** 互動式登入(使用者按下按鈕時呼叫) */
export async function signInWithGoogle(): Promise<GoogleUser> {
  const grant = await requestToken()
  const user = await fetchUserInfo(grant.token)
  startSession(user.email, grant)
  return user
}

/** 過期後重新登入(使用者按下按鈕時呼叫)。必須是同一個帳號,免得資料寫到別人名下 */
export async function reauthenticate(): Promise<void> {
  const email = session?.email
  if (!email) throw new Error('尚未登入')
  const grant = await requestToken(email)
  const user = await fetchUserInfo(grant.token)
  // 等待期間使用者已登出,這次的結果就不採用
  if (session?.email !== email) return
  if (user.email !== email) {
    throw new Error(`你選的是 ${user.email},請改選原本登入的 ${email}`)
  }
  startSession(email, grant)
}

/** 取得有效 access token;過期時顯示「重新登入」按鈕並等待,登入後接著執行 */
export async function getAccessToken(): Promise<string> {
  if (!session) throw new Error('尚未登入')
  if (Date.now() < session.grant.expiresAt) return session.grant.token
  setExpired(true)
  return new Promise((resolve, reject) => {
    waiters.push({ resolve, reject })
  })
}

export function signOutGoogle(): void {
  const token = session?.grant.token
  session = null
  clearTimeout(expiryTimer)
  setExpired(false)
  const pending = waiters
  waiters = []
  pending.forEach((w) => w.reject(new Error('已登出')))
  if (token) {
    loadGsi()
      .then((oauth2) => oauth2.revoke(token))
      .catch(() => {
        // 網路失敗時本地登出即可
      })
  }
}

async function fetchUserInfo(token: string): Promise<GoogleUser> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`無法取得使用者資訊(${res.status})`)
  const data = (await res.json()) as { email?: string; name?: string; picture?: string }
  if (!data.email) throw new Error('Google 帳號未提供 email')
  return { email: data.email.toLowerCase(), name: data.name ?? data.email, picture: data.picture ?? '' }
}
