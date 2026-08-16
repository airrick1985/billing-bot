/**
 * 診斷用探針:完全沒有任何 import。
 * 用來區分 /api/ocr 的 500 是「Vercel Function 基礎設施壞掉」
 * 還是「相依套件打包後在冷啟動崩潰」。
 *
 *   ping 正常 + ocr 500 → 問題出在 ai SDK 的相依鏈
 *   ping 也 500        → 問題出在專案的 Function 設定(Node 版本 / 框架預設)
 *
 * 確認 /api/ocr 修好後可以刪除這個檔案。
 */
export default function handler(
  _req: unknown,
  res: {
    status: (code: number) => { json: (body: unknown) => void }
  },
): void {
  res.status(200).json({
    ok: true,
    node: process.version,
    region: process.env.VERCEL_REGION ?? null,
    hasGoogleClientId: Boolean(process.env.GOOGLE_CLIENT_ID),
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
  })
}
