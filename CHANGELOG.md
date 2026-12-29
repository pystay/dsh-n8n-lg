# 变更记录

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

## [0.7.0] - 2026-12-29

### 安全

- 浮窗不再把 API Key 写入浏览器 `localStorage`（只保存 `baseUrl`；读到旧版本遗留的 `apiKey` 会自动清理）。
- Webhook 路径守卫改为循环解码至稳定（上限 5 层），挡住三层及以上编码的点段绕过白名单。
- `config` / 环境变量的 `baseUrl` 统一校验 `http(s)` 协议并去掉结尾斜杠。
- 状态落盘文件（快照/会话）在 POSIX 上权限收紧为 `0600`。

### 修复

- 暂停搭建会话时，`n8n_activate_workflow` / `n8n_deactivate_workflow` / `n8n_delete_workflow`
  与 `n8n_restore_workflow` 同样被拦下，不再出现「暂停了还能写」。
- `n8n_update_workflow` 显式传入非数组 `nodes` 时拒绝更新，不再静默清空工作流。
- 沙箱 `stop` / `logs` / `remove` 先校验容器归属标签，拒绝操作同名非托管容器。
- 状态文件为合法 JSON 但形状异常（`null` / 数组 / 标量等）时退化为空，不再让插件加载崩溃。
- 连接解析改为按来源成对：config 地址只配 config 密钥，环境变量地址只配环境变量密钥，不跨来源拼接。
- 读回验证失败不再记录 `stepId`；`verified=false` 的步骤不再被时间线标成 `done`；
  `n8n_add_nodes` 抛错时时间线步骤记为 `failed`，不会卡在 `running`。
- 搭建会话状态机：`completed` / `failed` / `cancelled` 为终态不可重新打开；
  新会话取代旧会话时把旧会话未完成步骤标为 `skipped`。
- 快照按实例过滤时不再匹配无 `baseUrl` 的旧快照，避免跨实例恢复。
- `n8n_open_editor` 按 HUD 是否真正挂载返回 `hudMounted` 与对应提示。

### 变更 / 优化

- HUD 销毁与菜单关闭时解绑 `document` 监听；工作流/执行列表数据未变化时不重建 DOM。
- `/health` 增加 `timeoutMs`，浮窗触发请求超时与服务端对齐（服务端超时 + 5s，且不低于 35s）。
- 文档同步：工具数、测试数与覆盖率、沙箱工具列表等。

测试 303 → 341，行覆盖 94.38%。

## [0.6.2] - 2026-12-29

### 适配 DSH 桌面端 0.4.0-rc.1

**这次不是零改动**：0.4.0 改了 `sessionController.prompt` 的签名，不修的话
「右键节点让 AI 改」会直接抛 `TypeError`（`signal.throwIfAborted()` 遇到 `undefined`）。

| 项 | 0.2.2-rc.1 | 0.4.0-rc.1 | 插件处理 |
|---|---|---|---|
| `sessionController.prompt(request, ?)` | 第二参是 `source` | 第二参变成 **`signal: AbortSignal`**，实现第一行就是 `signal.throwIfAborted()` | 0.4.0 传 `AbortSignal`，旧版不传 |
| `SessionPromptRequest.mode` | 无此字段 | 必填 `'queue' \| 'steer'` | 传 `mode: 'queue'` |
| `SessionSummary.updatedAt` | ISO 字符串 | 毫秒时间戳 `number` | 排序兼容两种（数值比较） |
| `webServer` 路由 `auth` | 默认不拦 | **默认 required**（无 cookie → 401） | 不影响：桌面端 UI 经 `dsh-app://app` 转发时自带 cookie |
| `dsh.client` 客户端加载 | `dsh.client.platform: "web"` | 同（由 `dsh-client-modules` 解析） | 不变 |
| `defineTool` / `ctx.tools.register` / `webServer.register` | ✓ | ✓ | 不变 |
| `dsh.bundle.patch` 机制 | ✓ | ✓ | 不变 |
| cordis / schemastery | 4.1.0 / 3.19.0 | 4.3.0 / 3.21.0 | Context / Schema API 不变 |

修复（`src/hud/bridge.ts`）：

- **版本探测**：0.4.0 的 `SessionController` 新增了 `resumeQueue` / `forkSession` 方法；
  再兜底看 `prompt` 源码里有没有 `throwIfAborted`（内置方法名不会被压缩改掉）。
- 0.4.0：`prompt.call(controller, request, new AbortController().signal)`，request 带 `mode: 'queue'`；
- 0.2.x：保持只传 request —— 旧版第二参是 `source`，把 signal 塞过去会污染消息来源；
- `updatedAt` 排序改用 `updatedAtMs()`：数字直接用，字符串走 `Date.parse`（此前是
  `String(...).localeCompare(...)`，对数字会按字典序排错，如 `"999" > "1000"`）。

#### 独立 profile 启动实测

用 0.4.0-rc.1 安装包（sha512 校验通过）解出的运行时 + 隔离 `DSH_HOME` 起独立 web profile，
装 `npm pack` 打出的 0.6.2 tgz：

| 检查 | 结果 |
|---|---|
| `dsh --version` | `0.4.0-rc.1` |
| `--dump-config` | bundle 层正确登记 `# == dsh-n8n-lg` / `id: n8n-lg` |
| 启动 | 无错误 |
| `GET /api/dsh-n8n-lg/health`（带 cookie） | 200，`aiBridge: true`，`sessionShape: { kind: "object", keys: ["items"], … }` |
| `GET /api/dsh-n8n-lg/health`（不带 cookie） | 401（0.4.0 的 auth 默认收紧，属宿主行为） |
| `POST /node-edit`、`/node-add` | 无会话时均 409 + 中文降级（`list()` 真实调通） |
| `index.html` 注入 | 包含 `dsh-n8n-lg/client.js`，combo URL 可取（200，v0.6.2） |

303 个测试全过（+5：0.4.0 的 signal/mode、旧版不传 signal、源码兜底识别、updatedAt 数字/混合排序），
`tsc --noEmit` 通过。

> devDependencies 仍保持 `^0.2.1-rc.2`：`dsh-tools@0.4.0-rc.1` 的 peer 要求
> `cordis ~4.3.0`，硬升同样会 ERESOLVE；`defineTool` 签名两版一致，编译期不受影响。

## [0.6.1] - 2026-11-05

### 适配 DSH 桌面端 0.2.2-rc.1

在 0.2.2-rc.1 上做了完整验证：**代码不需要任何改动**。

对比 0.2.1-rc.3 → 0.2.2-rc.1 的宿主 API，全部一致：

| 接口 | rc.3 | rc.1 | 变化 |
|---|---|---|---|
| `defineTool(options)` | ✓ | ✓ | 签名、字段、逻辑完全一致 |
| `sessionController.prompt(request, source)` | ✓ | ✓ | 无 |
| `sessionController.list(signal)` | ✓ | ✓ | 无 |
| content part `{ type: 'text', text }` | ✓ | ✓ | 无 |
| 会话字段 `sessionId / agentAvailable / updatedAt / running / blank` | ✓ | ✓ | 无 |
| `ctx.inject / provide / effect / on` | cordis 4.0.5 | cordis 4.1.0 | Context API 不变（minor 升级） |
| `Schema` | schemastery 3.18.5 | 3.19.0 | 不变（minor 升级） |

0.2.2-rc.1 的底层变化（不影响插件）：
- cordis `4.0.5 → 4.1.0`（cosmokit `1.8.6 → 1.9.0`）
- schemastery `3.18.5 → 3.19.0`
- dsh-tools 内部重构：`lib/index.js` 从 162KB 拆分出 `lib/pipeline.js`（34KB），
  peer deps 从 11 个精简到 7 个（移除 sandbox / ptc-runtime / working-directory）
- 新增 `dsh-plugin-manager` 依赖（宿主内部，插件不直接使用）

**没有升级 devDependency**：`dsh-tools@0.2.2-rc.1` 的 peer 要求 `cordis ~4.1.0`，
而本地 `cordis ^4.0.5`（4.0.5）不满足，硬升会让别人的 `npm install` 直接失败（ERESOLVE）。
而 `^0.2.1-rc.2` 在 semver 上已覆盖 `0.2.2-rc.1`，编译期用到的 `defineTool` 签名两版一致 —— 升级只有心理收益，没有实际收益。

#### 独立 profile 启动实测

静态对比只能证明「签名没变」，证明不了「插件能在新版宿主里加载」。所以又用
0.2.2-rc.1 安装包解出的运行时，配一个**隔离的 `DSH_HOME`** 起了独立 web profile
（不碰桌面端正在用的 `desktop` profile，也不需要桌面端先更新），把 `npm pack`
打出的 0.6.1 tgz 装进去：

| 检查 | 结果 |
|---|---|
| `dsh --version` | `0.2.2-rc.1` |
| `--dump-config` | bundle 层正确登记为 `# == dsh-n8n-lg` / `id: n8n-lg` |
| 启动 | 无错误 |
| `GET /api/dsh-n8n-lg/health` | 200，`aiBridge: true`，`sessionShape: { kind: "object", keys: ["items"], … }` |
| `POST /node-edit`、`/node-add` | 空 profile 无会话时均返回 409 + 中文原因（明确降级，不崩） |

`aiBridge: true` 是关键：说明 `ctx.inject(['sessionController'], cb)` 在 **cordis 4.1.0** 上正常工作、
服务仍带 `prompt`；HUD 路由返回 200 说明 `ctx.inject(['webServer'], cb)` + `register` 也正常。
两条 409 则证明 `sessionController.list()` 被**真实调用**过并返回了预期的 `{ items: [] }`。
服务能起来本身还顺带验证了 `ctx.tools.register`（21 个工具）与 **Schemastery 3.19** 的配置解析没抛错。

> 一个解包坑：宿主 `dsh-app-boot` 会扫描 `app.asar.unpacked/dsh/node_modules/@deepseek-ai/`
> 下每个包并读 `package.json`，缺一份就启动失败（报 `ENOENT …libreoffice-kit-win32-x64/package.json`）。
> 只解 JS、跳过整包会踩到；补上各包的清单文件即可，不必解几百 MB 的 program 目录。

298 个测试全过，`tsc --noEmit` 通过。

## [0.6.0] - 2026-11-01

### 修复：收起浮窗后悬浮球会「跳到别的位置」

现象：球在右下角时展开面板，再收起，球停在了左边 —— 看起来像自己跑掉了。

原因在**展开时的边界夹取**：

```
球在右下角          pos.left = 1226
面板宽 352，需要    pos.left ≤ 928
→ 夹到 928          位置被改写
收起               球停在 928（不是原来的 1226）
```

夹取本身是必要的（否则半个面板在屏幕外），但它**把位置改掉了**，收起时没有还原。

改成：**收起即归位** —— 位置重置为 `null`，交回 CSS 的 `right: 18px / bottom: 18px`，
并清掉 `localStorage` 里记的坐标（否则下次启动又回到被夹过的位置）。

行为因此变得可预期：**不管之前在哪、怎么拖过，收起后球一定在右下角**。

测试 297 → 298。

### 适配 DSH 桌面端 0.2.1-rc.3

在 rc.3 上做了完整验证：**代码不需要任何改动**。

对比两版的宿主 API，全部一致：

| 接口 | rc.2 | rc.3 |
|---|---|---|
| `sessionController.prompt` | `(request, source)` | `(request, source)` |
| content part | `{ type, text }` | 同 |
| `sessionController.list` | `list()` | `list(signal)` —— 新增可选参数 |
| 会话字段 | `sessionId / updatedAt / agentAvailable / …` | 同 |
| `defineTool` | ✓ | ✓ |

实测：rc.3 上启动无错误，`/health` 返回 `aiBridge: true`，`sessionShape` 结构一致，297 个测试全过。

**没有升级 devDependency**：`dsh-tools@rc.3` 的 peer 依赖 `dsh-llm@rc.3` 本地没有，
硬升会让别人的 `npm install` 直接失败（ERESOLVE）。而 `^0.2.1-rc.2` 在 semver 上
本来就覆盖 rc.3，编译期用到的 `defineTool` 签名两版一致 —— 升级只有心理收益，没有实际收益。

README 补了一节「宿主版本兼容性」，列出依赖的三个宿主接口，以及它们都是**探测而非假设**
（拿不到就降级，不会整体崩）。

### 新增：主题切换（深色玻璃 / 奶白）

浮窗右上角多了一个 ☀ / ☾ 按钮，一键在**深色玻璃**和**奶白**之间切换，选择记在
`localStorage`（`dsh-n8n-lg:theme`），下次打开还是上次那套。

**实现方式：CSS 变量，不是两套 CSS。**

两套主题各写一份样式，体积直接翻倍（`client.js` 50 kB → 100 kB）。所以把颜色抽成
38 个 `--n8n-*` 变量，规则只写一次，切换时只换变量值：

```
.dshn8n-root,.dshn8n-menu          { --n8n-fg:#e9edf7; ... }   /* 深色 */
.dshn8n-root.dshn8n-light,...light { --n8n-fg:#332d26; ... }   /* 奶白 */
```

代价是 `client.js` 从 48.4 → 53.7 kB（+5.3 kB），远小于复制整套样式的 +40 kB。

**两个实现细节：**

- 变量挂在 `.dshn8n-root` 和 `.dshn8n-menu` 上，而不是 `:root` —— 浮窗是注入到宿主页面里的，
  不该往全局塞变量；而右键菜单挂在 `body`（不在 root 内），所以它也要自己带一份变量。
- 主题类加在这两个元素上，菜单创建时按当前主题补类，否则浅色下菜单还是深色。

**奶白配色**：底色 `#fffdf8`，文字 `#332d26`（暖黑），强调 `#c4873c`（焦糖橙），
成功 `#5a9e5f`（苔绿）—— 整体偏暖，和深色版的冷蓝形成对比。

测试 274 → 283（主题读写 2 + 按钮切换 1 + 菜单带类 1 + 变量守卫 5）。

### 拖动定位

浮窗不再钉在右下角：**拖悬浮球**或**拖标题栏**都能把它挪到任意位置，松手即记住
（`localStorage` 的 `dsh-n8n-lg:pos`），下次打开还在那。

- **球和面板共用一个位置** —— 面板是从球的位置长出来的，分开记会错位；
- **拖出屏幕会被夹回来**（按视口尺寸和浮窗尺寸算边界），免得挪丢；
- **3px 以内算手抖**，不算拖动，点击照常生效；
- **拖完松手浏览器会补发一次 click**，不拦住就会出现「拖一下顺便把面板打开了」，
  所以拖动后短暂屏蔽点击；
- 拖动期间**关掉所有过渡**，否则位置变化有延迟、鼠标和面板会脱节；
- 按在标题栏的按钮上（刷新 / 主题 / 收起）不会触发拖动。

测试 287 → 295（拖拽 8 个）。

**修一个边界算错的问题**：一开始按 `root.offsetWidth` 算边界，但收起时面板还在 DOM 里
（用 `opacity` 隐藏，为了保留动画），`root` 的尺寸仍是整个面板的 352px ——
于是 54px 的小球被限制在「屏幕宽度 − 352」以内，拖不到右边和下边，手感像「拖不远」。
改成按**当前可见的元素**算：收起用球、展开用面板。另外展开时会重新夹一次位置
（面板比球大得多，从最右边展开会有半个面板在屏幕外）。

**再修一个「球只有下半截能拖」的问题**：收起时面板虽然 `opacity:0`，但仍**占位** 420px，
把 54px 的球挤到了容器底部；而拖动记录的是容器左上角，所以球实际位置在 `pos + 420` 处，
大半跑到屏幕外 —— 看起来就像「只有下半部分能拖」。

修法：隐藏的元素改成 `position:absolute` **脱离文档流**，容器尺寸只由当前可见元素决定；
面板的 `transform-origin` 从右下角改到左上角（球所在处），这样展开时是从球的位置长出来。

测试 295 → 297（CSS 结构守卫 2 个：隐藏元素必须 `position:absolute`、面板从左上角展开）。

### 动效

原则是**有反馈但不打扰**：短（0.1–0.2s）、柔和、不做无限循环（「运行中」除外）。

| 位置 | 效果 |
|---|---|
| 面板展开/收起 | 从玻璃球位置**放大淡入**（`scale(.95) → 1`，`transform-origin` 在右下角，跟球的位置一致） |
| 玻璃球 | 收起时缩成 `scale(.75)` 淡出，悬停上浮、按下回弹 |
| 右键菜单 | 从鼠标位置**轻微弹出**（`scale(.96)`，origin 在左上） |
| 按钮 | 按下 `scale(.97)`，hover/主题切换时颜色平滑过渡 |
| 列表项 | 悬停时边框提亮，明确「这一行可以点」 |
| 状态点 | **只有**「连接中 / 运行中」会呼吸脉冲，正常状态静止 |

**展开/收起原来用 `display:none ↔ flex`，没有过渡** —— 面板是硬生生出现/消失的。
改成 `opacity` + `scale` 的 class 切换后才有「弹出来」的感觉。

**尊重 `prefers-reduced-motion`**：系统开了「减少动态效果」时，所有动画和过渡整体关闭。

测试 283 → 287（动效守卫 4 个）。

### 细节打磨（同一版）

主题切换做完后又过了一遍「哪里看着不舒服」，修了这些：

| 问题 | 修法 |
|---|---|
| **滚动条没样式** —— 深色面板里冒出系统白滚动条，最扎眼 | 给 `::-webkit-scrollbar` 上主题色（8px 圆角） |
| **奶白主题的提示文字发虚** —— `#a3988a` 在 `#fffdf8` 上只有 **2.4:1** | 调到 `#857b6e`（**4.09:1**），弱化色 `#7a7064`（4.77:1） |
| **奶白下按钮 hover 看不出变化** —— hover 色是纯白，铺在米白上等于没变 | 改成暖灰 `rgba(246,240,231,1)` |
| **输入框没有焦点环** —— 只改边框色，键盘操作时看不出在哪 | 加 `box-shadow: 0 0 0 3px` 主题色光晕 |
| **选中文字是系统蓝** —— 深色面板里很刺眼 | `::selection` 用主题强调色 |
| **圆角 9/10/11/16 混用** | 统一成 8（控件）/ 10（卡片）/ 16（面板） |
| **空状态贴边一行灰字** | 居中 + 上下留白 |
| **`.dshn8n-btn.primary` 用了 `color-mix()`** —— 宿主 Electron 低于 Chrome 111 时整个 background 会失效，按钮变成没背景 | 先用纯色 `var(--n8n-accent)` 兜底，再叠渐变 |
| **浮动球的黑色阴影铺在米白上会发灰** | 阴影抽成 `--n8n-orb-shadow`，奶白用暖色阴影 |

另外把「变量完整性」固化成了测试（`test/theme.test.ts`）：引用到的变量必须两套都定义、
两套集合必须一致、不允许有定义了却没人用的。这类漏定义**不会报错**，只会让某个元素
变成透明，肉眼很难查。

## [0.5.1] - 2026-10-20

### 补全：画布上的「添加节点」

0.5.0 只做了「修改」，但当初要的是**添加和修改**。现在补齐对称的另一半：

- **右键画布空白处** → 「添加节点…」→ 写一句需求（"加一个 HTTP 请求节点，调用 https://…"）
- **右键节点** → 「修改这个节点…」（0.5.0 已有）

两者走同一条投递链路（`promptAgent`），只是指令不同：

| | 路由 | 指令里额外约束 |
|---|---|---|
| 修改 | `POST /node-edit` | 只改这一个节点、不动其他节点、不重排 |
| 添加 | `POST /node-add` | 用 `n8n_add_nodes` 追加、**必须接上位置（不要留孤立节点）**、不动已有节点 |

「必须接上位置」是刻意加的：孤立节点会让后续激活校验失败，而 Agent 很容易只加节点不连线。

节点上的右键事件加了 `stopPropagation()`，否则会连带触发空白处的「添加」菜单。

测试 263 → 274（新增：`buildNodeAddPrompt` 3 个、`/node-add` 路由 4 个、客户端右键 3 个）。

## [0.5.0] - 2026-10-20

### 新增：在画布上右键节点，用一句话让 AI 改它

n8n 拒绝被内嵌时，浮窗会画一张只读画布。现在这张画布不只是看的 —— **右键任意节点**，
写下你想怎么改（"把 URL 改成 …"、"method 换成 POST"、"加个重试"），回车即可交给 AI 执行。

**为什么浮窗不自己改**：浮窗跑在渲染进程里，没有 LLM，也不该直接写 n8n 库。
它只负责把需求描述清楚并**投递给 Agent**，由 Agent 用现有的 n8n 工具去改 ——
这样改法受和对话里完全一样的约束（先读后改、写前校验、自动快照、可回滚）。

**怎么打通的**：宿主提供了 `sessionController` 服务，它的
`prompt({ sessionId, requestId, content })` 能把一条用户消息投给 Agent。
插件的 `/health` 现在会返回 `aiBridge`，前端据此决定显示输入框还是提示不可用。

几个刻意的设计：

- **发给 Agent 的指令写死了边界**：「只改这一个节点、不要动其他节点、不要重排布局、
  改完校验」—— 否则 Agent 很容易顺手把整个工作流重写一遍；
- **会话挑最近的可用会话**（`agentAvailable` 为真、优先非空会话），插件没有
  「用户正在看哪个会话」的信息，这是能拿到的最接近的答案；只有一个对话时永远正确；
- **没有可用会话就明确报错**（409 + 中文原因），不静默失败；
- **切换工作流会收起未提交的需求**，避免发到另一个工作流上。

### 轻量化

- **`CHANGELOG.md` 不再进发布包**：`tgz 64.6 → 59.9 kB（-7.3%）`，文件 57 → 56。
  npm 页面本来也不展示它，版本历史在 GitHub 上。实现上有个坑：
  `files` 里的负向 glob（`!CHANGELOG.md`）对**显式列出的文件**无效 ——
  实测加了 `!` 体积一点没变，必须从 `files` 数组里**删掉**那一项。

### 新增

- `GET /api/dsh-n8n-lg/health` 增加 `aiBridge`（宿主能否投递消息）与
  `sessionShape`（会话列表的结构，**只有键名和数量，不含任何会话内容**，排障用）。

### 已知限制

- 需求投递的**成功路径**只在单测里覆盖过：验证时起的是空 profile，没有真实会话，
  实际投递需要你在桌面端打开一个对话后试用。
- 如果 n8n 允许被内嵌（浮窗显示的是真编辑器），画布不显示，右键功能不适用 ——
  那种情况下直接用 n8n 自己的编辑器更好。

## [0.4.2] - 2026-10-19

### 轻量化

- **编译产物不再带注释**（`tsconfig` 加 `removeComments: true`）：
  `tgz 82.3 → 59.4 kB（-28%）`，解压 `262.6 → 207.3 kB（-21%）`，文件数不变（55）。

  一个开关同时作用在两个地方，收益比预期大：
  - `lib/*.js` **175.7 → 155.7 kB**（注释原本占 7–18%，我写的中文注释比较多）；
  - `lib/*.d.ts` **40.6 → 19.1 kB** —— 声明文件里的 JSDoc 也一起被去掉了。
    代价是 IDE 里看不到类型注释；但对「装进 DSH 运行的插件」来说没人会去读它。

  调试不受影响：本地构建仍生成 sourcemap（`lib/**/*.map` 发布时已排除），要看注释直接看源码。

  **累计**：`0.4.0 的 101.0 kB → 59.4 kB`，**-41%**。

### 检查过但没有可挖的

- **客户端 bundle 的 CSS**：34 个 `.dshn8n-*` 类名全部在用，没有死规则。
- **`.js` 主体**：155.7 kB 已是 tsc 产物（无注释、target ES2022 用原生 `??` / 可选链），没有可再压的冗余。
- **minify 客户端 bundle**：`client.js` gzip 后只有 14 kB（实测 DSH webServer 开了 gzip），
  minify 只省约 4 kB，却要引入 10 MB 的 esbuild —— 不划算。

## [0.4.1] - 2026-10-17

适配 DSH 桌面端 **0.2.1-rc.2**（上一版 0.2.0-rc.2 仍然兼容）。

### 修复

- **`JsonValue` 不再从 `@deepseek-ai/dsh-tools` 导出** —— 0.2.1-rc.2 把它挪到了
  `dsh-util-values`，`tsc` 直接报 `TS2614: has no exported member 'JsonValue'`。
  现在插件**自带这份类型定义**（标准递归 JSON 联合，与 DSH 的完全同构）：
  既不再依赖 dsh 的内部实现包（`dsh-util-values` 只是 `dsh-tools` 的传递依赖，
  pnpm 隔离布局下直接 import 不可靠），也同时兼容新旧两版 DSH。

### 变更

- devDependencies 对齐桌面端：`cordis` 4.0.5 / `dsh-tools` 0.2.1-rc.2 / `schemastery` 3.18.5
  （此前为 4.0.4 / 0.0.1-rc.1 / 3.18.4）。换用新版类型跑 `tsc`、并用新版运行时跑全部
  249 个测试，均通过。
- 文档：0.2.1-rc.2 把核心打进 `resources/app.asar`（不再解包到 `extracted-app`），
  包名 `@deepseek-ai/dsh` → **`@deepseek-ai/dsh-desktop-host`**，入口 `lib/bin.js` → `lib/cli.js`，
  CLI 统一走 `resources/runtime/cli/bin/dsh.cmd`。`docs/演示-DSH调用n8n工具.md` 已更新。

### 修复

- **`n8n_restore_workflow` 能救回被删除的工作流了**。之前 `restore` 直接走
  `updateWorkflow`，工作流一旦删除就 404 —— 而 `n8n_delete_workflow` 的描述还写着
  「先快照，也许还要拿回来」，是句空头承诺。现在检测到 404 就**按快照重建**
  （n8n 分配新 id，结果带 `recreated: true`）。
  浮窗的回滚提示也会明确说「已按快照重建（新 id：xxx）」，
  而不是让用户在列表里突然看到一个陌生条目、不知道它就是刚回滚的那个。
- **`/health` 增加 `persistenceBroken`**：目录不可写或磁盘满时，快照与会话实际只在内存里，
  之前从外部完全看不出来，容易误以为「落盘了所以重启还在」。
- 修掉三处「只在内存」的过时描述（0.4.0 已经持久化）：
  `README.md`、`docs/搭建会话与凭据向导.md`、以及 `n8n_snapshot_workflow` /
  `n8n_get_build_session` 的工具描述 —— 这类描述会直接误导 Agent 的决策。

### 轻量化

- 发布包**不再包含 sourcemap**：`tgz 99.5 kB → 75.5 kB（-24%）`，文件数 `79 → 43`，
  解压体积 `372 kB → 246 kB`。插件是运行时装进 DSH 的，sourcemap 在运行时不参与任何逻辑；
  需要调试请从源码 `npm run build`（本地构建仍会生成 map）。
  实测数据：sourcemap 原本占解压体积的 **34%**（126 kB / 36 个文件）。

### 重构（行为不变）

- `src/tools/index.ts` 从 **670 行**拆成 5 个按用途划分的模块：`workflows`（CRUD / 触发 / 启停）、
  `executions`（查询 / 重试 / 停止）、`build`（加节点 / 编辑器 / 校验 / 快照 / 恢复）、
  `sessions`（会话控制）、`credentials`（凭据向导）。`index.ts` 只剩 39 行编排。
  最大单文件 **670 → 236 行**。
  **代价**：发布包 `tgz 75.8 → 78.4 kB（+2.6 kB）`，文件 43 → 55（每个模块多一份 .js/.d.ts）。
  用 3% 的体积换可维护性 —— 如果你更在意体积，这一步可以合回去。
- 顺手修掉两处**过时文案**（0.4.0 已经持久化，但描述还写着只在内存）：
  `n8n_snapshot_workflow` 的「snapshots live in memory only, cleared on restart」、
  `n8n_get_build_session` 的「会话只存在内存中」。

## [0.4.0] - 2026-10-17

### 变更（会影响现有调用方式）

- **`n8n_delete_workflow` 现在必须传 `confirm: true`**，否则直接拒绝执行。
  删除不可撤销，之前只在工具描述里写了「考虑先快照」—— 对 Agent 来说这只是一句
  它可能忽略的话。现在缺参数或传 `false` 都会报错，且**不会**真的删除。

### 新增

- **快照与搭建会话落盘**：默认写到 `~/.dsh/n8n-lg/`（`snapshots.json` / `sessions.json`），
  插件重启后仍在 —— 之前是纯内存，重启等于回滚点和搭建进度一起丢。
  - 原子写（先写 `.tmp` 再 rename），文件损坏时退化为空而不是让插件崩；
  - 快照按 n8n 实例地址隔离，多 profile 连不同实例时不会互相覆盖；
  - 重启后遗留的 `running` 会话会被标成 `failed`（否则时间线永远卡在 running）；
    `paused` 的保持 `paused`，暂停能跨重启生效；
  - 可关：`persistState: false`；可改目录：`stateDir`。

- **HTTP 层重试**：`GET` / `PUT` / `DELETE` 遇到 5xx 或网络错误会自动重试，
  默认最多 3 次（退避 300ms → 900ms）。`POST` **不重试** —— 创建工作流、
  重试执行这类请求不是幂等的，重发会多出一份。
  可用 `maxAttempts` / `retryBackoffMs` 调整，设 `maxAttempts: 1` 即关闭。
- **只读画布**：n8n 拒绝被 iframe 内嵌时，浮窗改为**自绘 SVG 画布**
  （`GET /api/dsh-n8n-lg/workflows/{id}/canvas`）。节点用圆角矩形、连线用贝塞尔曲线，
  AI 通道虚线、禁用节点半透明。画布数据只含节点名/短类型/坐标/连线 ——
  节点参数（可能有 URL、内联数据、凭据引用）一个字节都不给前端。
  实测三个真实工作流：体积 31KB → 8.5KB（压掉 72.8%）。
- `examples/hello-webhook.json`：可直接导入的最小示例（Webhook → Code），
  零凭据依赖，用来确认「装好了、能跑通」。

### 工程

- 接入测试覆盖率（`npm run coverage`）。首次接入就发现 **`src/config.ts`、
  `src/index.ts`、`src/tools/sandbox.ts` 是 0%** —— 插件装配路径（schema 默认值、
  `apply()` 注册了什么、沙箱工具挂没挂上）完全没有回归保护。已补 14 个测试，
  行覆盖 **88.79% → 94.75%**，测试 204 → 218。

## [0.3.0] - 2026-10-16

### 新增

- **搭建会话与进度时间线**：`n8n_begin_build_session` / `n8n_get_build_session` /
  `n8n_set_build_session_state`。`n8n_add_nodes` 会按 `stepId` 把结果记到对应步骤上；
  暂停会话会**真的拦下**所有写操作（包括浮窗里点的「启用」），不是只画个图标。
- **凭据向导**：`n8n_check_credentials` 列出工作流缺哪些凭据、涉及哪些节点。
  只读凭据**类型**，不读取也不索要任何密钥；无法判断的节点归入 `unverified` 而不是误报缺失。
- **内嵌编辑器探测** `GET /embed-check`：n8n 拒绝被内嵌时返回原因，
  浮窗改为显示说明 + 「在系统浏览器打开」。

### 修复

- **浮窗内嵌编辑器一片空白**：n8n 2.43.5 对所有 HTML 路由返回
  `X-Frame-Options: SAMEORIGIN`，而浮窗跑在自定义协议 `dsh-app://app` 上、与 n8n 不同源，
  浏览器直接拒绝渲染。
  > 此前判断「n8n 没有这个头、可以内嵌」是错的 —— 当时用 `curl -I`（HEAD）探测，
  > 而 n8n 对 HEAD 返回 404、不带任何安全头。错的是探测方法。

## [0.2.0] - 2026-10-15

### 新增

- 写前校验、读回验证、自动快照与一步回滚：
  `n8n_validate_workflow` / `n8n_snapshot_workflow` / `n8n_restore_workflow`
- 增量加节点 `n8n_add_nodes`：`stepId` 幂等（重试不会加两遍）、
  并发写不丢更新、非 `main` 通道（如 `ai_languageModel`）合并不覆盖
- 浮窗编辑器改为按**宿主的连接地址**打开（之前用的是浏览器地址，实例不同就会打不开）
- 测试 145 → 197，含基于真实 DOM 的浮窗测试

### 修复

- 凭据错配
- E2E 假绿灯（测试没真正验证触发结果）
- 连线指向不存在的节点时，本地只给 warning、请求发出去才被 n8n 以
  `400 unknown_connection_target` 打回 —— 现在改为写前 error

## [0.1.0] - 2026-10-14

首个可用版本：工作流 CRUD、执行查询与重试/停止、Webhook 触发、玻璃 HUD 浮窗、
内嵌 n8n 编辑器、Docker 沙箱（默认 5679，避开本机 5678）。
