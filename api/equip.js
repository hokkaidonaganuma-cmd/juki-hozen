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

// 記入ガイド：カーソルを合わせた欄について、何をどう書くかを短く案内する
function buildHelpPrompt({ maker, model, kishu, formName, field = {}, question }) {
  const f = [
    `欄の名前：${field.label || '（不明）'}`,
    field.section && `区分：${field.section}`,
    field.items && `検査内容：${field.items}`,
    field.item && `選んでいる検査内容：${field.item}`,
    `いま入っている値：${field.value ? `「${field.value}」` : '空欄'}`,
  ].filter(Boolean).join('\n');
  return `あなたは建設機械の特定自主検査に詳しい整備士で、記録表の記入を横で手伝っています。
特定自主検査記録表「${formName}」を記入中の人が、次の欄にカーソルを合わせました。

機械：メーカー「${maker || '不明'}」 型式「${model || '不明'}」 機種「${kishu || '不明'}」
${f}
${question ? `\n記入者からの質問：${question}\n` : ''}
ルール：
- ${question ? '質問に答える。' : 'この欄に何を書くか（何を確かめるか）を、記入者がすぐ分かるように説明する。'}
- この型式で分かることがあれば具体的な記入例や目安（数値・単位・書き方）を示す。確かでない数値は「カタログ・銘板で確認」と書き、推測で断定しない。
- いま入っている値が明らかにおかしければ一言指摘する。
- 日本語で、全体で150字以内。箇条書きは3つまで。前置きやあいさつは書かない。`;
}

const HELP_SCHEMA = { type: 'OBJECT', properties: { text: { type: 'STRING' } }, required: ['text'] };

async function callGemini(apiKey, model, prompt, schema = SCHEMA) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json', responseSchema: schema },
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
  const help = body.mode === 'help';
  if (help) {
    if (!body.field?.label && !body.question) return res.status(400).json({ error: '欄の名前が必要です。' });
  } else if (!body.model || !Array.isArray(body.rows)) {
    return res.status(400).json({ error: '型式と検査項目が必要です。' });
  }
  const prompt = help ? buildHelpPrompt(body) : buildPrompt(body);

  // 混み合い（503）・一時的な不調（500）・回数制限（429）のときは次のモデルで聞き直す
  const models = [...new Set([process.env.GEMINI_MODEL, 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].filter(Boolean))];
  let last = '';
  let busy = false;
  let limited = false;
  for (const m of models) {
    const r = await callGemini(apiKey, m, prompt, help ? HELP_SCHEMA : SCHEMA);
    if (r.status === 404) { last = `${m} が見つかりません`; continue; }
    const data = await r.json().catch(() => ({}));
    if (r.status === 503 || r.status === 500) { busy = true; last = `${m} が混雑中`; await new Promise((ok) => setTimeout(ok, 300)); continue; }
    if (r.status === 429) { limited = true; last = `${m} が回数制限中`; continue; }
    if (!r.ok) return res.status(502).json({ error: `Gemini エラー：${data.error?.message || r.status}` });
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '{}';
    try {
      const out = JSON.parse(text);
      return res.status(200).json({ ...out, model: m });
    } catch {
      return res.status(502).json({ error: 'AIの返答を読み取れませんでした。もう一度押してください。' });
    }
  }
  if (limited && !busy) {
    return res.status(429).json({ error: 'Gemini の利用回数の上限に達しました（無料枠の1分・1日あたりの上限など）。少し時間をおいてから「もう一度」を押してください。' });
  }
  if (busy || limited) {
    return res.status(503).json({ error: 'AI（Gemini）が混み合っていて、いまは答えられません。Google 側の一時的な混雑なので、少し待ってから「もう一度」を押してください。' });
  }
  return res.status(502).json({ error: `使えるモデルがありません（${last}）。GEMINI_MODEL を設定してください。` });
}
