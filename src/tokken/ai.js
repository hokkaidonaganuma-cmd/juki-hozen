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
