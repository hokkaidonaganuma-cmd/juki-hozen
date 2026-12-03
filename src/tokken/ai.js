// 型式から装備の有無・注意点をAI（Gemini）で判定する。
// APIキーはブラウザに置かず、Vercelの /api/equip（サーバー側）で使う。
export async function aiEquip({ machine, form, token }) {
  const rows = form.pages.flatMap((p) => p.rows || []).map((r) => ({
    id: r.id, no: r.no, label: r.place?.label || '', section: r.section,
    items: (r.contents || []).map((c) => c.label).join('、'),
  }));
  let res;
  try {
    res = await fetch('/api/equip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        maker: machine.maker || '', model: machine.model || '', kishu: machine.kishu || '',
        formName: `${form.name}（${form.id}）`, rows,
      }),
    });
  } catch {
    throw new Error('AI判定につながりませんでした。公開版（Vercel）で試してください（手元の npm run dev では動きません）。');
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `AI判定に失敗しました（${res.status}）`);
  const label = Object.fromEntries(rows.map((r) => [r.id, `${r.no} ${r.label}`]));
  out.not_equipped = (out.not_equipped || []).map((x) => ({ ...x, label: label[x.id] }));
  return out;
}

// 記入ガイド用の問い合わせ（1欄・まとめての両方）
async function postHelp(payload, { machine, form, token, signal }) {
  let res;
  try {
    res = await fetch('/api/equip', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        maker: machine?.maker || '', model: machine?.model || '', kishu: machine?.kishu || '',
        formName: form ? `${form.name}（${form.id}）` : '特定自主検査記録表',
        ...payload,
      }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('AIにつながりませんでした。公開版（Vercel）で試してください（手元の npm run dev では動きません）。');
  }
  const out = await res.json().catch(() => ({}));
  if (res.status === 404 && !out.error) throw new Error('AIにつながりませんでした。公開版（Vercel）で試してください（手元の npm run dev では動きません）。');
  if (!res.ok) {
    const err = new Error(out.error || `AIの案内を取得できませんでした（${res.status}）`);
    err.status = res.status;
    throw err;
  }
  return out;
}

// カーソルを合わせた欄の書き方をAIに聞く（question があればその質問に答える）
export async function aiFieldHelp({ field, question, ...ctx }) {
  const out = await postHelp({ mode: 'help', field, question: question || '' }, ctx);
  return out.text || '';
}

// 表題部の欄（kind: 'header'）・同じ区分の検査項目（kind: 'rows'）の案内をまとめて用意する。{ 欄名: 案内 } を返す
export async function aiFieldHelpBatch({ fields, kind = 'header', ...ctx }) {
  const out = await postHelp({ mode: 'help_batch', kind, fields }, ctx);
  return Object.fromEntries((out.items || []).filter((x) => x.label && x.text).map((x) => [x.label, x.text]));
}
