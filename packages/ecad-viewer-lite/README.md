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

## dev 期的 demo 数据

`vite.config.ts` 里的中间件把两个目录挂到 dev server 上（仅 dev 可用）：

- `/demos/*` → `packages/ecad-viewer-app/static/demos/*`
- `/test-demos/*` → `packages/kicad-parser/tests/demos/*`

以及 `/__list?dir=/demos/<项目>` 用于枚举目录下的 `.kicad_pro|sch|pcb`。

入口通过 URL query 指定，例如：

```
http://localhost:5173/?file=/demos/sonde%20xilinx/sonde%20xilinx.kicad_sch
```

## 目录

```
src/
  pages/        SchematicPage / PcbPage
  components/   KicadCanvas、HierarchyTree、PropertiesPanel、PcbLeftPanel
  utils/        file-loader、kicad-project、hierarchy、url
```