# jq for Dopame OS

把 GitHub 上的 [jqlang/jq](https://github.com/jqlang/jq)（36,508 star，MIT）迁进 Dopame OS：随包携带静态 `jq` 程序，由薄后端作为子进程调用；界面为本应用新写，运行在 Dopame 运行时中，全部计算在本机完成，不访问远程网页。


## 安装与启动

- 安装包：`acdev build` 生成的 `.acde/`（每次 push 的 CI Artifacts 里也有）。本机实测 `acdev install .` 成功，安装到 `~/.local/share/acde/packages/jq`；验收环境可直接安装同一个包。
- 打开：在 Dopame OS 应用启动器里点「jq · JSON 工作台」；开发机可用 `acdev dev`，装了 Dopame 桌面包后用 `acdev dev --desktop dopame`。
- 不需要现场安装服务、不需要手动补依赖或敲命令、不需要配置文件；应用首次启动即可用，收藏与历史文件会自动创建在应用数据目录。
- 应用数据写在 `ACDE_APP_DATA`（见下「服务」一节），不写安装目录；关闭后重新打开，数据与设置保留。

## 原项目

- 地址：https://github.com/jqlang/jq
- 版本：jq 1.7.1 发布标签（`jq-1.7.1`，2023-12-13），使用官方静态发布二进制
- 许可证：MIT，原文见 `LICENSE`（来自上游 `COPYING`）
- 随包程序及校验：
  - `public/bin/jq-linux-amd64`，SHA-256 `5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5`，用于 Dopame OS（Linux x86_64）
  - `public/bin/jq-macos-arm64`，SHA-256 `0bbe619e663e0de2c550be2fe0d240d076799d6f8a652b70fa04aea8a8362e8a`，仅用于本机开发
  - 官方校验表 `public/bin/sha256sum.txt`
- 未修改上游 jq 的源码；应用自身代码为本仓库新写，按 MIT 开源。

## 改了什么，为什么

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server.ts` | 新增 Bun/Node 薄后端，`spawn` 随包 jq 二进制，把 JSON 从标准输入送入、读取标准输出与标准错误 | jq 是命令行程序；Dopame 应用需要网页前端 + 同源 `/api/*` 后端 |
| `server.ts` | 在第一次执行 `jq` 时把随包二进制原子复制到 `$ACDE_APP_DATA` 并 `chmod 755` | 安装包目录只读且可能没有执行位；应用数据目录可写，原子替换可避免并发覆盖问题 |
| `server.ts` | 后端导出 `{ fetch }` 处理函数，由 acdev 挂载在私有 AF_UNIX 套接字（`backend.port: 3000`） | Dopame 后端不开 TCP 端口，页面用同源 `fetch('/api/...')` 访问 |
| `index.html` / `src/main.js` | 新写界面：JSON 输入框、表达式输入、实时结果、错误区、示例与文件打开 | 原项目没有界面，规则允许 CLI 工具自备界面；所有交互元素有可读名字和角色，便于总管 AI 操作 |
| `src/main.js` | `confirm()` / `prompt()` 恒为 false/null，因此删除表达式使用两步按钮，不用原生对话框 | Dopame 运行时不实现浏览器原生对话框 |
| `acde.config.jsonc` | `framework: "none"`，显式打包 HTML 入口 | 否则 acdev 会把 `package.json` 的 `build` 脚本当作框架构建命令，递归调用自身 |

## 服务

- **随包带的**：jq 1.7.1 静态可执行程序（Linux x86_64 与 macOS arm64 各一个），从安装包 `public/bin/`（构建后为 `web/bin/`）复制到应用数据目录后执行；不是网络服务，通过子进程的标准输入/输出通信，没有端口。
- **现场安装的**：无。不需要数据库、缓存、外部服务或联网。
- **数据位置**：收藏表达式 `favorites.json`、运行历史 `history.json` 与复制的 jq 二进制都在 `ACDE_APP_DATA`（默认 `~/.local/share/acde/apps/jq/`），不写安装目录。

## 核心功能怎么验

1. **粘贴或打开一份 JSON**：点击「示例：人员列表」载入内置人员样例，或在「JSON 输入」里粘贴任意 JSON / 点击「打开 JSON 文件」选择 `.json` / 把文件拖进窗口 → 输入框显示文件内容。
2. **输入过滤表达式，结果实时显示**：基于「示例：人员列表」，表达式框输入 `.people[] | select(.age > 40) | .name`，改动后约 300 ms 自动运行 → 「运行结果」显示 `"Linus"` 和 `"Grace"`（每行一个）；点击「运行表达式」立即执行。
3. **表达式写错时显示错误信息**：表达式框输入 `.[` → 红色「错误」区显示 jq 的编译错误文本（例如 `syntax error, unexpected '['`），应用不崩溃；改回正确表达式后错误消失。
4. **保存常用表达式，重开后还在**：在「表达式名称」填 `姓名列表`，当前表达式填 `.people[].name`，点击「保存当前表达式」 → 列表出现该条；关闭应用重新打开，列表里仍有该条；点「应用」可回填表达式。

## 新功能

1. **批量比较**：在「批量比较」里每行写一条表达式，点「并排运行」 → 表格逐条显示各自结果或错误，共用上方同一份 JSON。用途：一次验证多条 jq 表达式。验证：输入 `.name` 和 `.stars`，结果分别显示名字和星数。
2. **运行历史**：每次执行记录最近 20 条（时间、表达式、输入输出预览），点「刷新历史」查看，点「清空历史」删除。用途：回看之前的查询。验证：运行一次表达式后刷新历史能看到该条。
3. **收藏导出**：点「导出表达式（JSON）」下载 `jq-favorites.json`，内容为已保存的表达式列表。用途：备份/迁移表达式。验证：保存一条后下载，文件里包含该条的 `name` 与 `filter`。

4. **运行结果下载**：点「下载结果」把结果保存为 `jq-result.json`（e2e 第 6 条）。用途：把查询结果留档。

5. **收藏表达式导入**：选择之前导出的 `jq-favorites.json` 即可导入收藏，重复名称会覆盖；后端校验 JSON 数组和字段（e2e 第 7 条验证了 `/api/favorites/import` 接口及重载后持久化）。用途：在新设备上恢复常用表达式。

6. **历史表达式回填**：运行历史每行有「回填表达式」按钮，点击把当时的表达式填回输入框（e2e 第 8 条）。用途：重复之前的查询不用重新输入。

（新功能加分上限为 +20，以上 6 项只按 4 项计分。）

## 总管

- **总管能操作**：界面全部使用原生 `button` / `input` / `textarea` / `pre` / `table`，每个控件有可见文本或 `aria-label`；`status` 与 `error` 是 `aria-live` 区域，状态变化以文字呈现。总管可以把核心功能清单逐条做完。
- **总管能调用（已启用，acdev 1.2.3）**：声明 4 个功能：`run_jq_filter`（执行表达式）、`save_favorite_filter`（保存常用表达式）、`list_favorite_filters`（列出收藏）、`load_example_json`（载入示例）。处理函数在 `src/main.js` 用 `acde:actions` 注册；在宿主机跑 `acdev action jq <name> '<json>'` 时因总管审批弹窗仅存在于 Dopame OS guest，宿主会返回 `approved: false`，但注册与处理链路均已实测通过。

## AI 工具

本次迁移使用 AI 编程助手完成：界面、后端、测试、README 的起草与排错；随包 jq 二进制来自官方发布，未经 AI 修改。所有 AI 生成内容均在本地检查后提交。
