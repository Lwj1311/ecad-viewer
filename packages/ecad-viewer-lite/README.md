# ecad-viewer-lite

ECAD Viewer 的轻量前端：自己实现壳层（加载器、层级树、属性面板、PCB 侧栏），渲染与解析全部复用 monorepo 里的两个包。

- 解析：`@huaqiu/kicad-sexpr-parser`（`packages/kicad-parser`）
- 渲染：`@huaqiu/ecad-renderer`（`packages/ecad-renderer`，其内部再复用 `packages/ecad-viewer-app` 的视图与绘制代码）

本包**不再包含** `ecad-renderer` / `kicad-parser` 的副本，也不依赖 `ecad-viewer-app` 的打包产物。

## 依赖关系

```
ecad-viewer-lite ──> @huaqiu/ecad-renderer ──> ecad-viewer-app (源码, 编译期内联)
                └──> @huaqiu/kicad-sexpr-parser
```

`ecad-renderer` 的 `src/render.ts` 用相对路径直接引用 `../../ecad-viewer-app/src/**`，因此它必须在 monorepo 的 `packages/` 平级布局下构建。

## 构建顺序

两个被依赖包的 `dist` 不纳入版本库，新克隆后需先构建：

```bash
npm install                 # 在仓库根目录执行
npm run build:libs          # = 构建 kicad-parser + ecad-renderer
npm run dev:lite            # 启动本包 dev server
```

单独在本包内操作：

```bash
npm run dev        # vite dev，依赖上面两个包的 dist 已存在
npm run build      # tsc -b && vite build
npm run lint       # oxlint
```

改了 `ecad-renderer` / `ecad-viewer-app` 的源码后要重新 `npm run build --workspace=@huaqiu/ecad-renderer`，本包的 dev server 才会看到新产物（直接吃 `dist`，不走 source alias）。

## 数据来源：只读文件 API

前端不再自己读写本地文件，所有文件访问都走 `/api/*`（`server/fs-api.ts`）：

| 接口 | 说明 |
| --- | --- |
| `GET /api/health` | 返回 `{ok, mounts}`，用于探活 |
| `GET /api/list?dir=/a/b` | 列一层目录，返回 `{dir, parent, entries[]}`，`entries[].kind` 为 `sch/pcb/pro/sym/mod` |
| `GET /api/file?path=/a/b.kicad_sch` | 返回文件文本；带 `ETag`、支持 `If-None-Match` 304 与 gzip |

约束：扩展名白名单（`.kicad_pro|.kicad_sch|.kicad_pcb|.kicad_sym|.kicad_mod`）、只读、单文件默认 64 MB 上限、`..` 与绝对路径穿越一律 400。

## 三种运行方式

**1. dev（开发）**

```bash
npm run dev --workspace=ecad-viewer-lite
```

`vite.config.ts` 把两个仓库内目录挂成虚拟挂载点，供工程选择器浏览：

- `/demos` → `packages/ecad-viewer-app/static/demos`
- `/test-demos` → `packages/kicad-parser/tests/demos`

**2. preview（验证构建产物）**

```bash
npm run build --workspace=ecad-viewer-lite
npm run preview --workspace=ecad-viewer-lite
```

同一套 API 插件也挂到 `configurePreviewServer`，所以 preview 下选择器同样可用（注意：dev 的 demo 挂载点仍在，但 `/api` 与页面同源，需重新 build 后才含最新前端代码）。

**3. 独立服务（部署，唯一推荐）**

```bash
npm run build --workspace=ecad-viewer-lite
node packages/ecad-viewer-lite/server/index.ts --root D:\kicad-projects
# 或
npm run start:lite -- --root D:\kicad-projects
```

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--root, -r` | 必填 | 允许浏览的本机目录，只读；子目录自动可见 |
| `--port, -p` | 5174 | 端口 |
| `--host` | 127.0.0.1 | 改 `0.0.0.0` 才能被内网访问（会打印警告） |
| `--token` | 无 | 设置后所有 `/api/*` 需要 `?token=xxx` 或 `Authorization: Bearer xxx` |
| `--max-mb` | 64 | 单文件大小上限 |

服务只做两件事：托管 `dist` 静态资源、挂只读文件 API。解析与渲染仍在浏览器里完成，所以后端零依赖（Node 22.6+ 直接跑 `.ts`）。

SPA fallback 只对**无扩展名**路径生效；带扩展名的请求一律 404，避免把 `index.html` 当成 `.kicad_sch` 返回。

## 入口与 URL

不带参数打开是工程选择器（面包屑 + 目录/文件列表 + “继续上次”）。点开文件后会把 `?file=` 写回地址栏，可刷新、可分享：

```
http://localhost:5174/?file=/complex_hierarchy/complex_hierarchy.kicad_sch
http://localhost:5174/?file=/complex_hierarchy/complex_hierarchy.kicad_pcb
```

`src/utils/url.ts` 只认 `file` / `path` / `url` 三个参数名。

## 目录

```
server/         root-guard（路径校验）、fs-api（/api/*）、index（独立服务入口）
src/
  pages/        SchematicPage / PcbPage
  components/   KicadCanvas、HierarchyTree、PropertiesPanel、PcbLeftPanel、ProjectPicker
  utils/        file-loader（走 /api）、kicad-project、hierarchy、url
```