# Agent Note: HomeHistory 会话行内归档与置顶

Status: implemented

## Problem

首页融合面板 HomeHistory（遮蔽官方 WorkspaceBrowser）的会话行只提供「点击打开」与行尾 ⋯ 菜单/右键两种入口：归档必须先打开 ⋯ 菜单再选「归档会话」，多一次点击；同时面板缺少置顶能力——会话始终按 updatedAt 排序，长期关注的重要会话会被新会话不断挤到折叠区（VISIBLE_ROWS=3）以外。标题文案「History / 历史会话」也未与新面板承载的会话管理语义对齐。

## Decision

- 标题文案键 `browser.history` 中英改为「会话 / Sessions」；其余键不动。
- 会话行尾在 ⋯ 之前新增两个行内图标按钮（仍沿用 hover / focus-within 才显形、隐藏至 opacity 0 的既有行为）：置顶 ↗ 先、归档盒后、⋯ 最后。归档按钮直连既有 `archiveSession(sessionId)` 注入面， ⋯ 菜单里的归档项保留（右键与菜单通路不回归）；`browser.menu.archive` 文案两处共用。
- 置顶状态存 localStorage `dshtrading.home.history.pinned.v1`（`string[]`，按置顶先后排序；非法/损坏值回落空数组）。`togglePin` 未置顶时插到数组头部、已置顶时移除；图标复用 icons.tsx 既有的 `IconPin`（`pressed` 态切换填充与描边）。
- 列表排序：已置顶行按 pin 次序排在最前，未置顶行保持 updatedAt 降序；折叠区取排序后前 `VISIBLE_ROWS` 条（置顶行自然落在前三条内，超出部分仍由「展开其余 n 条」承接）。`hiddenCount = 排序总数 − 折叠条数`，展开/收起文案与按钮条件改用它。
- 行内按钮 aria-label/title 用 `browser.menu.pin` / `browser.menu.unpin`（中英：置顶/取消置顶，Pin to top/Unpin），置顶按钮带 `aria-pressed` 与 `data-active` 高亮态。
- 组件测试 `test/home-history.test.tsx` 新增 5 条（行内归档直连、置顶升顶/再点取消并写存储、折叠区外置顶后收起仍可见、读回存储次序、损坏存储回落），沿用文件内契约化 fake（不用 vi.fn，避免推高测试卫生棘轮计数）。

## Alternatives considered

- 从 ⋯ 菜单移除归档项：菜单变成只有重命名/分叉两项且 `MENU_HEIGHT` 钳位常量要跟着改；保留菜单项不增加点击成本，也保留右键快捷操作，未采用。
- 置顶存宿主工作区快照（`archivedSessionIds` 同款服务端状态）：需要扩宿主契约/请求，而置顶是纯客户端视图偏好（同 `OPEN_KEY`），localStorage 零后端成本，未采用。
- 置顶行按 updatedAt 而非 pin 次序排序：多条置顶时会随会话活动互相换位，用户找不到刚刚置顶的入口；pin 次序稳定，未采用。
- 折叠时固定显示「全部置顶 + 补足 3 条未置顶」：置顶很多时会突破折叠区的既有视觉高度预期，统一取排序后前 3 条更简单，未采用。

## Consequences

- 归档与置顶都可从行尾一键完成；右键/⋯ 菜单仍可用，行为与官方 archiveSession 语义（写宿主 archivedSessionIds）保持不变。
- 置顶是浏览器本地偏好（按 origin 存 localStorage），不跨设备同步；归档/工作区删除不会清理已存 pin id，但列表过滤会先滤掉归档行，陈旧 id 仅占存储、不影响渲染。
- 新增 2 个 locale 键（`browser.menu.pin` / `browser.menu.unpin`），dsh-i18n 中央词典随 locales 构建同步。

## Verification

- `pnpm --filter @dshtrading/client-ui-trading test`：98 文件 / 850 用例全过（含 home-history 12 条）。
- `pnpm --filter @dshtrading/client-ui-trading build` 通过；`node scripts/typecheck-gate.mjs --check` 棘轮通过。
- `node scripts/i18n-audit.mjs --check`：`dshtrading.market` 中央词典漂移错误消除（余下为上一提交 StrategyView 的两条存量错误，与本变更无关）。
- 测试卫生审计：`home-history.test.tsx` 无新增违规计数。
