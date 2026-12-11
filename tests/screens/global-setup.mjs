// 画面を比べる道具（D20 の 0）の準備。テストの前に1回動く（playwright.config.mjs の globalSetup）。
// 接続先がローカルの Supabase かを確かめ、テスト用のユーザーを作り直す（各ファイルの最初でも、もう一度作り直す。helpers.mjs の reseed）
import { reseed } from './helpers.mjs';

export default async function globalSetup() {
  if (!process.env.MANEY_LOCAL_API_URL || !process.env.MANEY_LOCAL_SERVICE_ROLE_KEY || process.env.MANEY_TARGET !== 'local') {
    throw new Error('画面を比べる道具は、ローカルの Supabase につないで動かす（npm run test:screens。D20）');
  }
  await reseed();
}
