// 会社の PC のページ（paste.html）から、番号だけで DB の関数を呼ぶ（D55 の2つ目。supabase/migrations/20261221180000_calendar_paste.sql）。
// supabase-js は使わない（ログインの入れ物を PC に作らないため）。cookie も付けない
import { ENV } from './env.ts';
import type { CalendarLevel } from './rows.ts';
import type { EventInput } from './paste-parse.ts';

/** code: 番号が違う・切れた・使った。offline: つながらない。unknown: 送ったが答えが返らない（入ったかもしれない）。refused: 断られた（入っていない） */
export type PasteError = 'code' | 'offline' | 'unknown' | 'refused';

const LENGTH = 8, TIMEOUT = 20_000;
/** 番号の文字だけにする。まぎらわしい字は直す（O→0、I と L→1）。DB の private.paste_code_hash と同じ */
const clean = (raw: string): string => raw.normalize('NFKC').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-HJKMNP-TV-Z]/g, '').slice(0, LENGTH);
/** 欄に出す形（7KQ4-M2XP） */
export function formatCode(raw: string): string {
  const c = clean(raw);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}
export const isFullCode = (raw: string): boolean => clean(raw).length === LENGTH;

type Answer = { status: number; body: Record<string, unknown> | null };
/** 答えが返らなければ null。JSON でない答え（会社のしくみが返した「止めました」のページなど）は body が null */
async function call(name: string, args: unknown, f: typeof fetch): Promise<Answer | null> {
  try {
    const res = await f(`${ENV.supaUrl}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: { apikey: ENV.supaKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args),
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT),
    });
    const body: unknown = await res.json().catch((e: unknown) => { if (e instanceof SyntaxError) return null; throw e; });
    return { status: res.status, body: body && typeof body === 'object' ? body as Record<string, unknown> : null };
  } catch { return null; }
}

/** 番号を確かめ、どのカレンダーに入るかを読む */
export async function openCode(code: string, f: typeof fetch = fetch): Promise<{ calendar: string; level: CalendarLevel } | { error: PasteError }> {
  const a = await call('open_paste_code', { p_code: clean(code) }, f), b = a?.body;
  if (!a || !b || a.status >= 500) return { error: 'offline' };
  if (b.code === 'MP001') return { error: 'code' };
  if (a.status >= 400) return { error: 'refused' };
  if (typeof b.calendar !== 'string') return { error: 'offline' };
  // 知らない範囲なら、名前を送らない側にする
  return { calendar: b.calendar, level: b.store_level === 'title' ? 'title' : 'busy' };
}

/** 期間の予定を入れ替える。番号はここで使い終わる */
export async function sendEvents(code: string, from: string, to: string, events: EventInput[], f: typeof fetch = fetch): Promise<{ deleted: number; inserted: number } | { error: PasteError }> {
  const a = await call('paste_calendar_events', { p_code: clean(code), p_from: from, p_to: to, p_events: events }, f), b = a?.body;
  if (b?.code === 'MP001') return { error: 'code' };
  if (!a || a.status >= 500 || a.status === 408) return { error: 'unknown' };
  if (a.status >= 400) return { error: 'refused' };
  return typeof b?.deleted === 'number' && typeof b.inserted === 'number' ? { deleted: b.deleted, inserted: b.inserted } : { error: 'unknown' };
}
