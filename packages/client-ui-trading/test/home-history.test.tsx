/**
 * HomeHistory 工作区删除入口冒烟：header ⋯ → 确认菜单（官方删除弹窗同语义
 * 的 desc/取消/确认三件套）→ deleteWorkspace 调用与失败原位呈报。
 *
 * 实测锚点（2026-09-06 删除工作区入口）：官方 WorkspaceBrowser 被本面板遮蔽后，
 * workspaces.delete 只能从这里走——入口缺失即功能缺失，渲染层回归靠这里兜。
 *
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { HomeHistory } from '../src/client/HomeHistory.tsx'

/** key 直出翻译（断言用 key 而非文案，与词典解耦）。 */
const t = (key: string): string => key

const WORKSPACES = {
  items: [{ workspaceId: 'ws-1', title: '研报工作区', path: '/tmp/ws-1', sessionIds: [], createdAt: '', updatedAt: '' }],
  archivedSessionIds: [],
  state: 'idle',
  phase: 'ready',
  error: null,
}

/** hero 态（当前会话 blank）才会物化 portal 容器渲染面板——0.1.7 当前会话
 *  按主视图 retain 计数（mainView）解出，不再有 SessionListState.current。 */
function sessionState(blank = true) {
  return {
    phase: 'ready',
    byId: {
      s1: {
        id: 's1', blank, origin: 'user', running: false, updatedAt: 0, displayTitle: '',
        retainedBy: { mainView: 1 },
      },
    },
  }
}

interface HomeHistoryOverrides {
  workspaces?: typeof WORKSPACES
  archiveSession?: (sessionId: string) => void
}

function homeHistoryProps(
  deleteWorkspace: (workspaceId: string) => Promise<void>,
  sessions: ReturnType<typeof sessionState> = sessionState(),
  overrides: HomeHistoryOverrides = {},
) {
  const workspaces = overrides.workspaces ?? WORKSPACES
  return {
    t,
    useSessions: (sel: (s: ReturnType<typeof sessionState>) => unknown) => sel(sessions),
    useWorkspaces: (sel: (s: typeof WORKSPACES) => unknown) => sel(workspaces as typeof WORKSPACES),
    openSession: () => {},
    startNewSession: () => {},
    renameSession: async () => {},
    forkSession: () => {},
    archiveSession: overrides.archiveSession ?? (() => {}),
    deleteWorkspace,
  }
}

function renderHomeHistory(
  deleteWorkspace: (workspaceId: string) => Promise<void>,
  sessions?: ReturnType<typeof sessionState>,
  overrides?: HomeHistoryOverrides,
) {
  // portal 挂载面：HomeHistory 找 [data-composer-seat] 并把面板并进其父容器。
  const seat = document.createElement('div')
  seat.setAttribute('data-composer-seat', '')
  const scrollBody = document.createElement('div')
  seat.appendChild(scrollBody)
  document.body.appendChild(seat)
  const view = render(<HomeHistory {...(homeHistoryProps(deleteWorkspace, sessions, overrides) as never)} />)
  return { seat, ...view }
}

const ROW_SESSIONS = {
  phase: 'ready',
  byId: {
    s1: { id: 's1', blank: true, origin: 'user', running: false, updatedAt: 100, displayTitle: '', retainedBy: { mainView: 1 } },
    s2: { id: 's2', blank: false, origin: 'user', running: false, updatedAt: 10, displayTitle: 'Alpha', retainedBy: {} },
    s3: { id: 's3', blank: false, origin: 'user', running: false, updatedAt: 20, displayTitle: 'Beta', retainedBy: {} },
    s4: { id: 's4', blank: false, origin: 'user', running: false, updatedAt: 30, displayTitle: 'Gamma', retainedBy: {} },
    s5: { id: 's5', blank: false, origin: 'user', running: false, updatedAt: 5, displayTitle: 'Delta', retainedBy: {} },
  },
}

const ROW_WORKSPACES = {
  ...WORKSPACES,
  items: [{ workspaceId: 'ws-1', title: '研报工作区', path: '/tmp/ws-1', sessionIds: ['s1', 's2', 's3', 's4', 's5'], createdAt: '', updatedAt: '' }],
}

const titlesOf = (elements: HTMLElement[]): string[] => elements.map(el => el.textContent ?? '')

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))))
})

afterEach(() => {
  cleanup()
  document.querySelector('[data-composer-seat]')?.remove()
  vi.unstubAllGlobals()
})

describe('HomeHistory 工作区删除入口', () => {
  it('有作用域工作区：header ⋯ 存在，点击打开确认菜单（desc + 取消 + 删除）', () => {
    const { getByRole, getByText } = renderHomeHistory(async () => {})
    const more = getByRole('button', { name: 'browser.ws.aria' })
    fireEvent.click(more)
    expect(getByText('browser.ws.delete.desc')).toBeTruthy()
    expect(getByRole('button', { name: 'browser.ws.cancel' })).toBeTruthy()
    expect(getByRole('button', { name: 'browser.ws.delete' })).toBeTruthy()
  })

  it('用户打开非 blank 会话时首页历史面板退场（工作区管理入口不可达）', () => {
    // Given 当前会话是非 blank 的历史会话（mainView 保留在 s1，blank=false）
    // When 渲染 HomeHistory
    const { queryByRole } = renderHomeHistory(async () => {}, sessionState(false))
    // Then 面板整板让位对话列：工作区 ⋯ 入口不渲染
    expect(queryByRole('button', { name: 'browser.ws.aria' })).toBeNull()
  })

  it('用户没有主视图保留的会话时首页历史面板退场', () => {
    // Given 会话列表存在但没有任何会话被主视图 retain（mainView 计数为空）
    const sessions = sessionState()
    const idle = { ...sessions, byId: { s1: { ...sessions.byId.s1, retainedBy: {} } } }
    // When 渲染 HomeHistory
    const { queryByRole } = renderHomeHistory(async () => {}, idle)
    // Then 无当前会话：工作区 ⋯ 入口不渲染
    expect(queryByRole('button', { name: 'browser.ws.aria' })).toBeNull()
  })

  it('无工作区：不渲染 ⋯ 入口', () => {
    const empty = { ...WORKSPACES, items: [] }
    const props = { ...homeHistoryProps(async () => {}), useWorkspaces: (sel: (s: typeof empty) => unknown) => sel(empty) }
    const seat = document.createElement('div')
    seat.setAttribute('data-composer-seat', '')
    document.body.appendChild(seat)
    const { queryByRole } = render(<HomeHistory {...(props as never)} />)
    expect(queryByRole('button', { name: 'browser.ws.aria' })).toBeNull()
  })

  it('确认删除：deleteWorkspace 收到作用域工作区 id，成功后菜单关闭', async () => {
    const deleteWorkspace = vi.fn(async () => {})
    const { getByRole } = renderHomeHistory(deleteWorkspace)
    fireEvent.click(getByRole('button', { name: 'browser.ws.aria' }))
    fireEvent.click(getByRole('button', { name: 'browser.ws.delete' }))
    expect(deleteWorkspace).toHaveBeenCalledWith('ws-1')
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
  })

  it('删除失败：错误原位呈报（role=alert），按钮恢复可点，重试成功后关闭', async () => {
    const deleteWorkspace = vi.fn<(workspaceId: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(undefined)
    const { getByRole } = renderHomeHistory(deleteWorkspace)
    fireEvent.click(getByRole('button', { name: 'browser.ws.aria' }))
    fireEvent.click(getByRole('button', { name: 'browser.ws.delete' }))
    const alert = await waitFor(() => getByRole('alert'))
    expect(alert.textContent).toBe('boom')
    const retry = getByRole('button', { name: 'browser.ws.delete' }) as HTMLButtonElement
    expect(retry.disabled).toBe(false)
    fireEvent.click(retry)
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
  })

  it('pending 中：外点不关闭菜单（官方弹窗防误关同语义）', async () => {
    let resolveDelete: (() => void) | undefined
    const deleteWorkspace = () => new Promise<void>((resolve) => { resolveDelete = resolve })
    const { getByRole } = renderHomeHistory(deleteWorkspace)
    fireEvent.click(getByRole('button', { name: 'browser.ws.aria' }))
    fireEvent.click(getByRole('button', { name: 'browser.ws.delete' }))
    expect(getByRole('status').textContent).toBe('browser.ws.delete.pending')
    fireEvent.pointerDown(document.body)
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    resolveDelete?.()
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
  })
})

describe('HomeHistory 会话行内归档与置顶', () => {
  it('用户直接点击行尾归档按钮：不经 ⋯ 菜单即可归档该行会话', () => {
    // Given 作用域工作区按更新时间显示三条历史会话（Gamma/Beta/Alpha）
    const archived: string[] = []
    const { getAllByRole, getByRole } = renderHomeHistory(async () => {}, ROW_SESSIONS as never, {
      workspaces: ROW_WORKSPACES,
      archiveSession: (sessionId: string) => { archived.push(sessionId) },
    })
    // Then 行内按钮顺序为「会话主体 → 置顶 → 归档 → ⋯」，归档图标在 ⋯ 之前
    const row = getByRole('button', { name: 'Gamma' }).parentElement
    const rowButtons = Array.from(row?.querySelectorAll('button') ?? []).map(button => button.getAttribute('aria-label') ?? button.textContent)
    expect(rowButtons).toEqual(['Gamma', 'browser.menu.pin', 'browser.menu.archive', 'browser.menu.aria'])
    // When 用户直接点击第一行的归档图标
    fireEvent.click(getAllByRole('button', { name: 'browser.menu.archive' })[0])
    // Then archiveSession 收到该行会话 id，且没有弹出 ⋯ 菜单
    expect(archived).toEqual(['s4'])
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })

  it('用户点击行尾置顶按钮：该会话升到首位并可再次点击取消置顶', () => {
    // Given 三条可见会话按更新时间排序 Gamma/Beta/Alpha
    const { getAllByText, getAllByRole, getByRole } = renderHomeHistory(async () => {}, ROW_SESSIONS as never, { workspaces: ROW_WORKSPACES })
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha)$/))).toEqual(['Gamma', 'Beta', 'Alpha'])
    // When 用户点击第三行 Alpha 的置顶按钮
    fireEvent.click(getAllByRole('button', { name: 'browser.menu.pin' })[2])
    // Then Alpha 置顶到首位，按钮切换为已按下的取消置顶并写入本地存储
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha)$/))).toEqual(['Alpha', 'Gamma', 'Beta'])
    const unpin = getByRole('button', { name: 'browser.menu.unpin' })
    expect(unpin.getAttribute('aria-pressed')).toBe('true')
    expect(JSON.parse(localStorage.getItem('dshtrading.home.history.pinned.v1') ?? '[]')).toEqual(['s2'])
    // When 用户再次点击同一个按钮取消置顶
    fireEvent.click(unpin)
    // Then 列表恢复更新时间排序，本地存储同步清空
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha)$/))).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(getAllByRole('button', { name: 'browser.menu.pin' })).toHaveLength(3)
    expect(JSON.parse(localStorage.getItem('dshtrading.home.history.pinned.v1') ?? '[]')).toEqual([])
  })

  it('用户置顶折叠区外的会话：展开置顶后收起，置顶行仍留在可见三条内', () => {
    // Given 四条历史会话默认折叠只显示前三条，Delta 隐藏
    const { getAllByRole, getAllByText, getByRole, queryByText } = renderHomeHistory(async () => {}, ROW_SESSIONS as never, { workspaces: ROW_WORKSPACES })
    expect(queryByText('Delta')).toBeNull()
    // When 用户展开全部并点击第四条 Delta 的置顶按钮
    fireEvent.click(getByRole('button', { name: 'browser.showMore' }))
    fireEvent.click(getAllByRole('button', { name: 'browser.menu.pin' })[3])
    // Then Delta 立即升到首位
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha|Delta)$/))).toEqual(['Delta', 'Gamma', 'Beta', 'Alpha'])
    // When 用户收起列表
    fireEvent.click(getByRole('button', { name: 'browser.showLess' }))
    // Then 置顶的 Delta 仍然可见，第四条 Alpha 被折叠
    expect(queryByText('Delta')).not.toBeNull()
    expect(queryByText('Alpha')).toBeNull()
    expect(getByRole('button', { name: 'browser.showMore' })).toBeTruthy()
  })

  it('用户上次置顶过会话：重新渲染时读回置顶次序并排在未置顶会话之前', () => {
    // Given 本地存储已有置顶次序 [s5, s2]
    localStorage.setItem('dshtrading.home.history.pinned.v1', JSON.stringify(['s5', 's2']))
    // When 渲染面板
    const { getAllByText } = renderHomeHistory(async () => {}, ROW_SESSIONS as never, { workspaces: ROW_WORKSPACES })
    // Then 置顶会话按存储次序排在最前，折叠只留前三条（Delta/Alpha/Gamma）
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha|Delta)$/))).toEqual(['Delta', 'Alpha', 'Gamma'])
  })

  it('用户的置顶存储损坏：忽略坏值并回落到更新时间排序', () => {
    // Given 本地存储的置顶值不是字符串数组
    localStorage.setItem('dshtrading.home.history.pinned.v1', '{"oops":true}')
    // When 渲染面板
    const { getAllByText, queryByRole } = renderHomeHistory(async () => {}, ROW_SESSIONS as never, { workspaces: ROW_WORKSPACES })
    // Then 面板不崩，按更新时间降序显示 Gamma/Beta/Alpha，且无任何已置顶按钮
    expect(titlesOf(getAllByText(/^(Gamma|Beta|Alpha)$/))).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(queryByRole('button', { name: 'browser.menu.unpin' })).toBeNull()
  })
})
