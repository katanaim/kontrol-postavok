// send-reminders: push-напоминания, когда сайт закрыт.
//
// • pg_cron каждые 5 минут (заголовок x-cron-secret = секрет CRON_SECRET, в базе — Vault «kontrol_cron_secret»):
//   для каждой подписки из push_subscriptions считает напоминания по местному времени устройства
//   общим модулем ../_shared/reminders.ts (тот же расчёт, что у сайта), отправляет новые (Web Push, VAPID)
//   и отмечает их в push_log: задачу — не чаще раза в день, готовность заказа — один раз.
//   Подписки, которых больше нет у службы push (404/410), удаляет.
// • Сайт сразу после включения уведомлений ({ action: 'test', endpoint } с входом владельца):
//   проверочное уведомление на это устройство.
// • Для разработчика, только с x-cron-secret: { selftest: true } — проверка шифрования и подписи VAPID
//   без отправки; { probe: { at, endpoints } } — вся цепочка для явно перечисленных подписок в момент at.
//
// Секреты функции: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET.
// Выкладка: npx supabase functions deploy send-reminders --project-ref bzdabtoxydaylnxhqpjc --no-verify-jwt --use-api
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { dueReminders, localNow, selectForPush, validTimeZone, type Reminder } from '../_shared/reminders.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const VAPID = {
  subject: Deno.env.get('VAPID_SUBJECT') ?? '',
  publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
  privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
};
const FALLBACK_TZ = 'Europe/Moscow';
const TTL = 12 * 60 * 60; // служба push хранит недоставленное (телефон без связи) 12 часов

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const db = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string; tz: string | null; created_at: string };
type Payload = { title: string; body: string; tag: string; url: string };
type Sent = { ok: true } | { ok: false; gone: boolean; retry: boolean; status: number; error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const shortEndpoint = (endpoint: string) => { try { return new URL(endpoint).host; } catch { return 'endpoint'; } };

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const pushOptions = () => ({ TTL, urgency: 'high', vapidDetails: VAPID });

/** Зашифровать и отправить одно уведомление на одно устройство. */
async function send(sub: Sub, payload: Payload): Promise<Sent> {
  let details: { endpoint: string; method: string; headers: Record<string, string | number>; body: Uint8Array | null };
  try {
    details = webpush.generateRequestDetails(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      pushOptions(),
    );
  } catch (e) {
    return { ok: false, gone: false, retry: false, status: 0, error: `encrypt: ${message(e)}` };
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(details.headers)) if (k.toLowerCase() !== 'content-length') headers.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(details.endpoint, { method: details.method, headers, body: details.body, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    return { ok: false, gone: false, retry: true, status: 0, error: `network: ${message(e)}` };
  }
  const text = (await res.text().catch(() => '')).slice(0, 200);
  if (res.ok) return { ok: true };
  return { ok: false, gone: res.status === 404 || res.status === 410, retry: res.status === 429 || res.status >= 500, status: res.status, error: text };
}

const payloadOf = (r: Reminder): Payload => ({ title: r.title, body: r.body, tag: r.tag, url: r.url });

/**
 * Запуск по расписанию: всем устройствам — их напоминания на сейчас.
 * only — проверка разработчиком: только эти подписки и момент at вместо текущего.
 */
async function runCron(at = new Date(), only?: string[]) {
  const sb = db();
  const counts = { subscriptions: 0, due: 0, sent: 0, skipped: 0, removed: 0, failed: 0 };
  const errors: string[] = [];

  const query = sb.from('push_subscriptions').select('endpoint, user_id, p256dh, auth, tz, created_at');
  const { data: subs, error } = only ? await query.in('endpoint', only) : await query;
  if (error) throw new Error(`push_subscriptions: ${error.message}`);
  counts.subscriptions = subs.length;
  if (!subs.length) return { ok: true, ...counts, errors };

  const users = [...new Set(subs.map((s) => s.user_id as string))];
  const { data: rows, error: stateError } = await sb.from('app_state').select('user_id, data').in('user_id', users);
  if (stateError) throw new Error(`app_state: ${stateError.message}`);
  const stateOf = new Map((rows ?? []).map((r) => [r.user_id as string, r.data as Record<string, unknown>]));

  for (const sub of subs as Sub[]) {
    const state = stateOf.get(sub.user_id);
    if (!state) continue;
    const tz = validTimeZone(sub.tz) ?? FALLBACK_TZ;
    const now = localNow(tz, at);
    const due = dueReminders(state, now.date, now.time);
    counts.due += due.length;
    if (!due.length) continue;

    const { data: log, error: logError } = await sb.from('push_log').select('key, day')
      .eq('endpoint', sub.endpoint).or(`day.eq.${now.date},key.like."ready:*"`);
    if (logError) { errors.push(`push_log: ${logError.message}`); continue; }
    const created = new Date(sub.created_at);
    const fresh = selectForPush(due, {
      date: now.date,
      sent: (log ?? []) as { key: string; day: string }[],
      notified: state.notified,
      subscribedAt: Number.isNaN(created.getTime()) ? null : localNow(tz, created),
    });
    counts.skipped += due.length - fresh.length;

    for (const r of fresh) {
      // Сначала занимаем запись в журнале: параллельный запуск то же самое второй раз не отправит.
      const { data: claimed, error: claimError } = await sb.from('push_log')
        .upsert({ endpoint: sub.endpoint, key: r.key, day: now.date }, { onConflict: 'endpoint,key,day', ignoreDuplicates: true })
        .select('key');
      if (claimError || !claimed?.length) {
        counts.skipped++;
        if (claimError) errors.push(`push_log claim: ${claimError.message}`);
        continue;
      }
      const res = await send(sub, payloadOf(r));
      if (res.ok) { counts.sent++; continue; }
      if (res.gone) {
        // Подписки больше нет (отписались, удалили сайт, сменился браузер) — удаляем вместе с журналом.
        await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        counts.removed++;
        break;
      }
      counts.failed++;
      errors.push(`${shortEndpoint(sub.endpoint)} ${r.kind}: ${res.status} ${res.error}`.trim());
      // Временная ошибка (нет связи, перегрузка) — снимаем отметку, через 5 минут попробуем снова.
      if (res.retry) await sb.from('push_log').delete().match({ endpoint: sub.endpoint, key: r.key, day: now.date });
    }
  }
  return { ok: true, ...counts, errors };
}

/** Проверочное уведомление на устройство владельца сразу после включения. */
async function sendTest(req: Request, body: Record<string, unknown>) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
  if (!token || !endpoint) return json({ ok: false, error: 'unauthorized' }, 401);
  const sb = db();
  const { data: user, error } = await sb.auth.getUser(token);
  if (error || !user?.user) return json({ ok: false, error: 'unauthorized' }, 401);
  const { data: sub } = await sb.from('push_subscriptions').select('endpoint, user_id, p256dh, auth, tz, created_at')
    .eq('endpoint', endpoint).eq('user_id', user.user.id).maybeSingle();
  if (!sub) return json({ ok: false, error: 'not subscribed' }, 404);
  const res = await send(sub as Sub, {
    title: 'Уведомления включены',
    body: 'Напоминания будут приходить, даже когда сайт закрыт.',
    tag: 'push-test',
    url: '#/settings',
  });
  if (!res.ok && res.gone) await sb.from('push_subscriptions').delete().eq('endpoint', endpoint);
  return json(res.ok ? { ok: true } : { ok: false, status: res.status }, res.ok ? 200 : 502);
}

// ---------- Самопроверка: шифрование (RFC 8291) и подпись VAPID (RFC 8292) без отправки ----------

const enc = (s: string) => new TextEncoder().encode(s);
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromB64url(s: string) {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

async function selftest() {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  const text = JSON.stringify({ title: 'Проверка', body: 'Самопроверка шифрования', tag: 'selftest', url: '#/' });
  const details = webpush.generateRequestDetails(
    { endpoint: 'https://push.example.invalid/selftest', keys: { p256dh: b64url(uaPublic), auth: b64url(authSecret) } },
    text,
    pushOptions(),
  );
  // Расшифровываем, как браузер: заголовок aes128gcm (RFC 8188) — salt, rs, ключ сервера; затем ECDH + HKDF.
  const body = new Uint8Array(details.body);
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, body.slice(21 + idlen)));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  const decrypted = plain[end] === 2 && new TextDecoder().decode(plain.slice(0, end)) === text;

  const authHeader = String(details.headers.Authorization ?? '');
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(authHeader);
  let vapidSignature = false;
  let claims: { aud?: string; sub?: string; exp?: number } = {};
  if (m) {
    const [h, p, s] = m[1].split('.');
    const pub = await crypto.subtle.importKey('raw', fromB64url(m[2]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    vapidSignature = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(s), enc(`${h}.${p}`));
    claims = JSON.parse(new TextDecoder().decode(fromB64url(p)));
  }
  return {
    ok: decrypted && vapidSignature && m?.[2] === VAPID.publicKey,
    decrypted,
    vapidSignature,
    vapidKeyMatches: m?.[2] === VAPID.publicKey,
    headers: Object.keys(details.headers).sort(),
    aud: claims.aud,
    sub: claims.sub,
    expiresInMin: claims.exp ? Math.round((claims.exp * 1000 - Date.now()) / 60_000) : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);
  const raw: unknown = await req.json().catch(() => null);
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  try {
    if (sameSecret(req.headers.get('x-cron-secret') ?? '', CRON_SECRET)) {
      if (body.selftest === true) return json(await selftest());
      // { probe: { at, endpoints } } — вся цепочка для перечисленных подписок в заданный момент;
      // настоящие устройства, не названные явно, не затрагиваются.
      const probe = body.probe as { at?: unknown; endpoints?: unknown } | undefined;
      if (probe && typeof probe === 'object') {
        const at = new Date(String(probe.at));
        const endpoints = Array.isArray(probe.endpoints) ? probe.endpoints.filter((e): e is string => typeof e === 'string') : [];
        if (Number.isNaN(at.getTime()) || !endpoints.length) return json({ ok: false, error: 'probe needs at and endpoints' }, 400);
        return json(await runCron(at, endpoints));
      }
      const result = await runCron();
      console.log(JSON.stringify({ run: 'cron', ...result, errors: result.errors.length }));
      if (result.errors.length) console.error(result.errors.join('\n'));
      return json(result);
    }
    if (body.action === 'test') return await sendTest(req, body);
    return json({ ok: false, error: 'unauthorized' }, 401);
  } catch (e) {
    console.error(message(e));
    return json({ ok: false, error: message(e) }, 500);
  }
});
