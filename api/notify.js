// Vercel サーバー関数：特定自主検査・車検の期限をメールで知らせる
//
// ・毎朝（vercel.json の crons）Vercel が GET で呼ぶ → 通知をオンにしている台帳ごとに、
//     期限の30日前・7日前・当日になった機械があればメール。月曜は期限切れの機械もまとめて知らせる
// ・マスタ編集の「テストメールを送る」が POST { test: true, owner_id } で呼ぶ → 今の状況をすぐ送る
//
// 送信元の Gmail は、マスタ編集の「期限のメール通知」で台帳ごとに登録する（notify_settings 表）。
//
// 環境変数（Vercel の Settings → Environment Variables）
//   SUPABASE_SERVICE_ROLE_KEY … 毎朝の自動送信で全台帳を読むためのキー（Supabase の Settings → API）
//   CRON_SECRET               … 毎朝の呼び出しが Vercel からのものか確かめる合言葉（任意の長い文字列）
//   VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY … 設定済みのもの

import nodemailer from 'nodemailer';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const NOTICE_DAYS = [30, 7, 0];

// 日本時間の今日（YYYY-MM-DD）
function todayJst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const jp = (d) => (d ? d.replace(/-/g, '/') : '―');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function rest(path, auth, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: auth.apikey, Authorization: auth.bearer, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && (data.message || data.error)) || `Supabase ${r.status}`);
  return data;
}

// 期限の近い・切れている機械を集める
function collect(machines, today) {
  const items = [];
  for (const m of machines) {
    const name = [m.kanri_no, m.kishu, m.maker, m.katashiki].filter(Boolean).join(' ');
    for (const [kind, date] of [['特定自主検査', m.next_legal_date], ['車検', m.shaken_date]]) {
      if (!date) continue;
      const diff = daysBetween(today, date);
      if (diff <= 30) items.push({ name, kind, date, diff });
    }
  }
  return items.sort((a, b) => a.diff - b.diff);
}

function buildMail(items, appUrl, title) {
  const label = (x) => (x.diff < 0 ? `期限切れ（${-x.diff}日超過）` : x.diff === 0 ? '今日が期限' : `あと${x.diff}日`);
  const text = [
    `${title}`,
    '',
    ...items.map((x) => `・${x.name}　${x.kind} ${jp(x.date)}　${label(x)}`),
    '',
    `台帳を開く：${appUrl}`,
    '（このメールは重機保全台帳から自動で送っています。通知の設定はマスタ編集で変えられます）',
  ].join('\n');
  const rows = items
    .map((x) => `<tr><td style="padding:4px 8px;border-bottom:1px solid #ddd">${esc(x.name)}</td><td style="padding:4px 8px;border-bottom:1px solid #ddd">${x.kind}</td><td style="padding:4px 8px;border-bottom:1px solid #ddd">${jp(x.date)}</td><td style="padding:4px 8px;border-bottom:1px solid #ddd;color:${x.diff < 0 ? '#b3261e' : x.diff <= 7 ? '#b26a00' : '#333'};font-weight:bold">${label(x)}</td></tr>`)
    .join('');
  const html = `<div style="font-family:sans-serif;font-size:14px;color:#222">
<p>${esc(title)}</p>
<table style="border-collapse:collapse;font-size:13px"><tr style="background:#f3efe4"><th style="padding:4px 8px;text-align:left">機械</th><th style="padding:4px 8px;text-align:left">種類</th><th style="padding:4px 8px;text-align:left">期限</th><th style="padding:4px 8px;text-align:left">状況</th></tr>${rows}</table>
<p><a href="${esc(appUrl)}">台帳を開く</a></p>
<p style="color:#888;font-size:12px">このメールは重機保全台帳から自動で送っています。通知の設定はマスタ編集で変えられます。</p></div>`;
  return { text, html };
}

// 台帳ごとに登録した Gmail（なければ環境変数 GMAIL_USER / GMAIL_APP_PASSWORD）で送る
function senderOf(setting) {
  const user = setting?.gmail_user || process.env.GMAIL_USER || '';
  const pass = (setting?.gmail_app_password || process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, '');
  return user && pass ? { user, pass } : null;
}

async function send(sender, to, subject, body) {
  const transport = nodemailer.createTransport({ service: 'gmail', auth: sender });
  try {
    await transport.sendMail({ from: `重機保全台帳 <${sender.user}>`, to: to.join(', '), subject, ...body });
  } catch (e) {
    if (e.code === 'EAUTH' || e.responseCode === 535) {
      throw new Error('Gmail にログインできませんでした。送信元の Gmail アドレスとアプリ パスワードを確かめてください（ふだんのパスワードでは送れません）。');
    }
    throw e;
  }
}

const parseEmails = (s) => String(s || '').split(/[\s,、]+/).filter((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v));

export default async function handler(req, res) {
  const appUrl = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const today = todayJst();

  // ----- テスト送信（マスタ編集のボタン）-----
  if (req.method === 'POST') {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const auth = { apikey: ANON_KEY, bearer: req.headers.authorization || '' };
    if (!body.owner_id || !auth.bearer.startsWith('Bearer ')) return res.status(401).json({ error: 'ログインが必要です。' });
    try {
      const isAdmin = await rest('rpc/team_is_admin', auth, { method: 'POST', body: JSON.stringify({ target_owner: body.owner_id }) });
      if (isAdmin !== true) return res.status(403).json({ error: 'テストメールを送れるのは管理者だけです。' });
      const [setting] = await rest(`notify_settings?owner_id=eq.${body.owner_id}&select=emails,gmail_user,gmail_app_password`, auth);
      const to = parseEmails(setting?.emails);
      if (!to.length) return res.status(400).json({ error: '送り先が保存されていません。送り先を入力して「保存」してから押してください。' });
      const sender = senderOf(setting);
      if (!sender) return res.status(400).json({ error: '送信元の Gmail が登録されていません。「送信元の Gmail」を登録してください。' });
      const machines = await rest(`machines?owner_id=eq.${body.owner_id}&select=kanri_no,kishu,maker,katashiki,next_legal_date,shaken_date`, auth);
      const items = collect(machines, today);
      const title = items.length
        ? `【テスト】期限が30日以内・期限切れの機械が${items.length}件あります（${jp(today)}現在）。`
        : `【テスト】期限が30日以内・期限切れの機械はありません（${jp(today)}現在）。このメールが届けば通知の設定は完了です。`;
      await send(sender, to, `【重機保全台帳】期限のお知らせ（テスト）`, buildMail(items, appUrl, title));
      return res.status(200).json({ ok: true, to: to.join('、'), count: items.length });
    } catch (e) {
      return res.status(500).json({ error: String(e.message || e).startsWith('Gmail に') ? e.message : `送信に失敗しました：${e.message || e}` });
    }
  }

  // ----- 毎朝の自動送信（Vercel Cron）-----
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET / POST only' });
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (!SERVICE_KEY) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY がありません。' });
  const auth = { apikey: SERVICE_KEY, bearer: `Bearer ${SERVICE_KEY}` };
  const monday = new Date(`${today}T00:00:00Z`).getUTCDay() === 1;
  const results = [];
  try {
    const settings = await rest('notify_settings?enabled=eq.true&select=owner_id,emails,last_sent_on,gmail_user,gmail_app_password', auth);
    for (const s of settings) {
      const to = parseEmails(s.emails);
      const sender = senderOf(s);
      if (!to.length || !sender || s.last_sent_on === today) continue;
      const machines = await rest(`machines?owner_id=eq.${s.owner_id}&select=kanri_no,kishu,maker,katashiki,next_legal_date,shaken_date`, auth);
      const items = collect(machines, today);
      const hits = items.filter((x) => NOTICE_DAYS.includes(x.diff));
      const overdue = items.filter((x) => x.diff < 0);
      if (!hits.length && !(monday && overdue.length)) continue;
      // 今日の節目になった機械＋期限切れの機械（月曜、または節目があった日）を送る
      const list = [...hits, ...overdue].sort((a, b) => a.diff - b.diff);
      const title = `期限が近い・切れている機械があります（${jp(today)}現在）。`;
      const subject = `【重機保全台帳】期限のお知らせ ${hits.length ? `${hits.length}件の期限が近づいています` : `期限切れ${overdue.length}件`}`;
      try {
        await send(sender, to, subject, buildMail(list, appUrl, title));
        await rest(`notify_settings?owner_id=eq.${s.owner_id}`, auth, { method: 'PATCH', body: JSON.stringify({ last_sent_on: today }) });
        results.push({ owner: s.owner_id, sent: list.length });
      } catch (e) {
        results.push({ owner: s.owner_id, error: String(e.message || e) });
      }
    }
    return res.status(200).json({ ok: true, today, results });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
