import { useState } from 'react'
import Icon from './components/Icon'
import LoginGate from './components/LoginGate'
import Menu, { type MenuItem } from './components/Menu'
import Onboarding, { resetOnboarding } from './components/Onboarding'
import PhotoFolderLink from './components/PhotoFolderLink'
import SessionExpired from './components/SessionExpired'
import StepBar from './components/flow/StepBar'
import { AuthProvider, useAuth } from './hooks/useAuth'
import { useBillingFlow, type Stage } from './hooks/useBillingFlow'
import { useSettings } from './hooks/useSettings'
import { folderUrl } from './lib/google/drive'
import { parseSpreadsheetId, spreadsheetUrl } from './lib/google/sheets'
import AdminPage from './pages/AdminPage'
import FlowPage from './pages/FlowPage'
import botPhoto from './assets/bot-photo.png'

type View = 'flow' | 'admin'

const STEP_OF: Record<Stage, 1 | 2 | 3> = {
  capture: 1,
  processing: 2,
  review: 2,
  done: 3,
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  )
}

function AppShell() {
  const { status } = useAuth()
  // 登入後才掛載工作區:流程狀態(照片、辨識結果)跟著登入階段走,登出即清空
  return status === 'ready' ? <Workspace /> : <LoginGate />
}

function Workspace() {
  const { user, role, signOut, activeProject, ocrConfig, updateProjectDriveFolder } = useAuth()
  const { settings, updateProvider } = useSettings()
  const flow = useBillingFlow({
    activeProject,
    settings,
    ocrConfig,
    user,
    updateProjectDriveFolder,
  })
  const [view, setView] = useState<View>('flow')
  const [tourKey, setTourKey] = useState(0)

  const sheetId = activeProject ? parseSpreadsheetId(activeProject.sheetId) : ''
  const folderId = activeProject?.driveFolderId.trim() ?? ''

  const menuItems: MenuItem[] = [
    {
      label: '請款總表',
      icon: 'table',
      href: sheetId ? spreadsheetUrl(sheetId) : undefined,
      disabled: !sheetId,
      hint: sheetId ? undefined : '未設定',
    },
    {
      label: '照片資料夾',
      icon: 'folder',
      href: folderId ? folderUrl(folderId) : undefined,
      disabled: !folderId,
      hint: folderId ? undefined : '尚未建立',
    },
    'separator',
    ...(role === 'admin'
      ? ([
          {
            label: view === 'admin' ? '回到請款流程' : '管理後台',
            icon: 'gear',
            onSelect: () => setView((v) => (v === 'admin' ? 'flow' : 'admin')),
          },
        ] satisfies MenuItem[])
      : []),
    {
      label: '使用教學',
      icon: 'help',
      onSelect: () => {
        resetOnboarding()
        setTourKey((k) => k + 1)
      },
    },
    'separator',
    { label: '登出', icon: 'logout', onSelect: signOut },
  ]

  return (
    <div className="min-h-svh">
      <Onboarding key={tourKey} />
      <SessionExpired />

      <header className="ui-toolbar sticky top-0 z-30 border-b border-[var(--ui-sep)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
          <img
            src={botPhoto}
            alt=""
            className="h-8 w-8 shrink-0 rounded-[9px] border border-[var(--ui-sep)] bg-[#ffe9a8] object-cover"
          />
          <h1 className="shrink-0 text-[15px] font-semibold tracking-tight">
            {view === 'admin' ? '管理後台' : '廠商請款助理'}
          </h1>

          <div className="hidden flex-1 justify-center md:flex">
            {view === 'flow' && <StepBar current={STEP_OF[flow.stage]} />}
          </div>
          <div className="flex-1 md:hidden" />

          {view === 'admin' ? (
            <button
              type="button"
              onClick={() => setView('flow')}
              className="ui-btn ui-btn-primary px-3.5 py-1.5 text-[14px]"
            >
              完成
            </button>
          ) : (
            <div className="hidden items-center sm:flex">
              {sheetId && (
                <a
                  href={spreadsheetUrl(sheetId)}
                  target="_blank"
                  rel="noreferrer"
                  title={`開啟「${activeProject?.name}」的請款總表(Google Sheet)`}
                  className="ui-btn ui-btn-ghost px-2.5 py-1.5 text-[13px] text-[var(--ui-ink-2)]"
                >
                  <Icon name="table" size={16} />
                  總表
                </a>
              )}
              <PhotoFolderLink
                label="照片"
                className="ui-btn ui-btn-ghost px-2.5 py-1.5 text-[13px] text-[var(--ui-ink-2)]"
              />
            </div>
          )}

          <Menu
            label="帳號與更多功能"
            triggerClassName="ui-focusable grid h-9 w-9 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-[var(--ui-sep)] bg-[var(--ui-accent)] text-[13px] font-semibold text-white transition hover:brightness-95"
            trigger={
              user?.picture ? (
                <img
                  src={user.picture}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                (user?.name?.slice(0, 1) ?? '?')
              )
            }
            header={
              <>
                <p className="truncate text-[14px] font-semibold">{user?.name}</p>
                <p className="truncate text-[12px] text-[var(--ui-ink-2)]">{user?.email}</p>
              </>
            }
            items={menuItems}
          />
        </div>

        {/* 手機:流程指示放在工具列下方一列 */}
        {view === 'flow' && (
          <div className="flex justify-center border-t border-[var(--ui-sep)] px-4 py-2 md:hidden">
            <StepBar current={STEP_OF[flow.stage]} />
          </div>
        )}
      </header>

      <main className="mx-auto max-w-5xl px-4 py-5 sm:py-8">
        {view === 'admin' ? (
          <AdminPage />
        ) : (
          <FlowPage flow={flow} settings={settings} onUpdateProvider={updateProvider} />
        )}
      </main>
    </div>
  )
}

export default App
