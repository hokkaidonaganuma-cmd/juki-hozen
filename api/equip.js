// Vercel サーバー関数：型式から装備の有無と点検の注意点を Gemini で判定する
// Gemini の API キーは利用者ごとに「⚙ マスタ編集 → AI判定（Gemini）」で登録したもの（user_api_keys 表）を使う。
// 環境変数（Vercel の Settings → Environment Variables）
//   GEMINI_MODEL   … 使うモデル（任意。既定は gemini-flash-latest）
//   VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY … ログイン確認・キーの読み出し用（保全台帳で設定済みのもの）

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

async function loggedIn(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ') || !SUPABASE_URL || !SUPABASE_KEY) return false;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: auth, apikey: SUPABASE_KEY } });
  return r.ok;
}

// ログイン中の利用者が登録した Gemini キーを読む（行単位のアクセス制限で本人の行だけが返る）
async function userGeminiKey(req) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/user_api_keys?select=gemini_api_key`, {
    headers: { Authorization: req.headers.authorization, apikey: SUPABASE_KEY },
  });
  if (!r.ok) return '';
  const rows = await r.json().catch(() => []);
  return (rows[0] && rows[0].gemini_api_key) || '';
}

// キーが使えるかだけを確かめる（モデル一覧を1件取得）
async function testKey(apiKey) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
    headers: { 'x-goog-api-key': apiKey },
  });
  if (r.ok) return { ok: true };
  const data = await r.json().catch(() => ({}));
  return { ok: false, error: data.error?.message || String(r.status) };
}

function buildPrompt({ maker, model, kishu, formName, rows }) {
  const list = rows.map((r) => `${r.id}｜No.${r.no} ${r.label}（${r.section}）：${r.items}`).join('\n');
  return `あなたは建設機械の特定自主検査に詳しい整備士です。
次の機械について、特定自主検査記録表「${formName}」の各検査箇所が、この型式に装備されているかを判定してください。

機械：メーカー「${maker}」 型式「${model}」 機種「${kishu}」

検査箇所の一覧（id｜番号 名称（区分）：検査内容）
${list}

ルール：
- not_equipped には、この型式に「付いていない」と確信できる検査箇所だけを入れる。分からないもの・機種によって違うものは入れない。
  例：電子制御エンジンなら噴射圧力・噴霧状態、HST式でなければHST関係、エアブレーキでなければエアブレーキ関係、など。
- reason は日本語30字以内。confidence は high / medium。
- notes には、この型式で点検時に特に気をつける点がある検査箇所だけ、日本語40字以内で書く（10件以内）。一般論は書かない。
- general には機械全体の注意点を日本語60字以内で1つ（なければ空文字）。
- id は一覧にあるものだけを使う。`;
}

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    not_equipped: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, reason: { type: 'STRING' }, confidence: { type: 'STRING' } }, required: ['id', 'reason'] } },
    notes: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, note: { type: 'STRING' } }, required: ['id', 'note'] } },
    general: { type: 'STRING' },
  },
  required: ['not_equipped', 'notes'],
};

async function callGemini(apiKey, model, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!(await loggedIn(req))) return res.status(401).json({ error: 'ログインが必要です（保全台帳にログインした状態で使ってください）。' });

  const apiKey = await userGeminiKey(req);
  if (!apiKey) {
    return res.status(400).json({ error: 'Gemini の API キーが登録されていません。保全台帳の「⚙ マスタ編集 → AI判定（Gemini）」で登録してください。' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  if (body.test) {
    const t = await testKey(apiKey);
    return t.ok ? res.status(200).json({ ok: true }) : res.status(400).json({ error: `キーが使えません：${t.error}` });
  }
  if (!body.model || !Array.isArray(body.rows)) return res.status(400).json({ error: '型式と検査項目が必要です。' });
  const prompt = buildPrompt(body);

  const models = [process.env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-2.5-flash'].filter(Boolean);
  let last = '';
  for (const m of models) {
    const r = await callGemini(apiKey, m, prompt);
    if (r.status === 404) { last = `${m} が見つかりません`; continue; }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: `Gemini エラー：${data.error?.message || r.status}` });
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '{}';
    try {
      const out = JSON.parse(text);
      return res.status(200).json({ ...out, model: m });
    } catch {
      return res.status(502).json({ error: 'AIの返答を読み取れませんでした。もう一度押してください。' });
    }
  }
  return res.status(502).json({ error: `使えるモデルがありません（${last}）。GEMINI_MODEL を設定してください。` });
}
