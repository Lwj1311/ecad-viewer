/**
 * URL 参数解析 —— 从 window.location 获取 dsh / dev 传来的入口文件 URL
 *
 * 统一约定：URL 路径就是前端可 fetch 的路径
 *   Dev 模式：?file=/demos/sonde%20xilinx/sonde%20xilinx.kicad_sch
 *   DSH 模式：dsh 会替换成它的 HTTP server 路径
 */

/** 从 URL query 中解析入口文件路径 */
export function getEntryFileFromURL(): string | null {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('file') ?? params.get('path') ?? params.get('url')
  if (!raw) return null
  // 解码 URL 编码，然后保留 / 分隔
  return raw
}
