import { useEffect, useRef, useState } from 'react';
import { aiFieldHelp, aiFieldHelpBatch } from './ai.js';
import { baseGuide } from './fieldGuide.js';

// 記入ガイド：記録表の入力中、カーソルを合わせた欄の書き方を右側（狭い画面では右下）に表示する。
// ・基本の説明（fieldGuide.js）はカーソルを合わせるとすぐ出す（AIは使わない）
// ・AIへの問い合わせは「AIに聞く」ボタンを押したときだけ（無料枠を使い切らないため）。
//   1回の問い合わせで「まとめて」用意し、回数を抑える
//     表題部 … 表題部の欄すべて
//     検査項目 … 同じ区分（エンジン・走行装置など）の行すべて
// ・AIの案内は端末に覚えておき、一度聞いた欄はボタンなしで表示する

const CACHE_KEY = 'tk-ai-help-v2';
const CACHE_MAX = 600;
const WIDE_MIN = 230; // 右の空きがこれ以上なら横に置く
const COOL_MSG = 'AIの無料枠の回数上限に達しました。1分ほど待ってからもう一度押してください。';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const loadCache = () => { try { return JSON.parse(store.get(CACHE_KEY, '{}')) || {}; } catch { return {}; } };
const saveCache = (c) => {
  const keys = Object.keys(c);
  if (keys.length > CACHE_MAX) keys.slice(0, keys.length - CACHE_MAX).forEach((k) => delete c[k]);
  store.set(CACHE_KEY, JSON.stringify(c));
};

// フォーカスした要素から「どの欄か」を読み取る
function describeField(el) {
  // 記入タブと、上の検査年月日などの欄だけが対象（位置合わせ・印刷タブは除く）
  if (!el || el.closest('.ai-guide') || !el.closest('.ov-entry, .tk-editor-head')) return null;
  const row = el.closest('[data-ai-row]');
  if (row) {
    return {
      label: row.dataset.aiRow, section: row.dataset.aiSection || '', items: row.dataset.aiItems || '',
      item: el.dataset.aiItem || '', value: el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : '',
    };
  }
  const label = el.closest('label.tk-field')?.querySelector('span')?.textContent
    || el.getAttribute('aria-label') || el.getAttribute('placeholder');
  if (!label || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return null;
  return { label: label.trim(), value: el.value || '' };
}

// 表題部など、まとめて用意する対象の欄（検査項目の行は除く）
function headerFields(root) {
  const seen = new Set();
  return [...root.querySelectorAll('.ov-entry label.tk-field, .tk-editor-head label.tk-field')]
    .filter((l) => !l.closest('[data-ai-row]'))
    .map((l) => ({ label: (l.querySelector('span')?.textContent || '').trim(), value: l.querySelector('input, textarea, select')?.value || '' }))
    .filter((f) => f.label && !seen.has(f.label) && seen.add(f.label));
}

// 同じ区分の検査項目の行
function sectionRows(root, section) {
  const seen = new Set();
  return [...root.querySelectorAll('[data-ai-row]')]
    .filter((r) => (r.dataset.aiSection || '') === section)
    .map((r) => ({ label: r.dataset.aiRow, items: r.dataset.aiItems || '' }))
    .filter((f) => f.label && !seen.has(f.label) && seen.add(f.label));
}

// ブラウザの Gemini に貼り付ける質問文（型式＋検査項目の一覧）を作る
function buildWebPrompt(root, machine, form, onlyBlank) {
  const all = [...root.querySelectorAll('[data-ai-row]')];
  const blank = all.filter((r) => !['ok', 'ng', 'na'].some((c) => r.classList.contains(c)));
  const rows = onlyBlank && blank.length ? blank : all;
  let sec = null;
  const lines = [];
  rows.forEach((r) => {
    const s = r.dataset.aiSection || '';
    if (s !== sec) { sec = s; lines.push('', `【${s || 'その他'}】`); }
    lines.push(`${r.dataset.aiRow}：${r.dataset.aiItems || '―'}`);
  });
  const m = [machine?.maker && `メーカー「${machine.maker}」`, `型式「${machine?.model || '不明'}」`, machine?.kishu && `機種「${machine.kishu}」`].filter(Boolean).join(' ');
  return {
    count: rows.length,
    text: `建設機械の特定自主検査${form?.name ? `（${form.name}）` : ''}の記録表を記入します。
機械：${m}

次の検査項目について、この型式での
・具体的な点検方法（どこを・どうやって見るか）
・良否の判定基準（基準値・使用限度があれば数値と単位）
・この型式に装備されていない項目（記録表で「―（対象外）」にしてよいもの）
を、区分ごとに表で詳しく教えてください。確かでない数値は推測せず「取扱説明書で確認」と書いてください。
${lines.join('\n')}`,
  };
}

const groupOf = (f) => (f.items !== undefined && f.items !== '' ? `sec:${f.section || ''}` : 'head');

export default function AiGuide({ rootRef, machine, form, getToken }) {
  const [open, setOpen] = useState(false); // 狭い画面で開いているか
  const [field, setField] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null); // { text, soft }
  const [question, setQuestion] = useState('');
  const [place, setPlace] = useState({ wide: false, left: 0, width: 0 });
  const [onlyBlank, setOnlyBlank] = useState(true);
  const [web, setWeb] = useState(null); // { count, text, copied }
  const cache = useRef(loadCache());
  const ctrl = useRef(null);
  const fieldRef = useRef(null);
  const pending = useRef({}); // まとめて問い合わせ中のもの（グループ名 → Promise）
  const retryRef = useRef(null);

  // 広い画面では記録表を左に寄せて右にガイドの場所を作る（tokken.css の body.ai-guide-on）
  useEffect(() => {
    document.body.classList.add('ai-guide-on');
    return () => document.body.classList.remove('ai-guide-on');
  }, []);

  // 右の空きの大きさを測って置き場所を決める
  useEffect(() => {
    const measure = () => {
      const r = rootRef.current?.getBoundingClientRect();
      if (!r) return;
      const left = r.right + 16;
      const width = Math.min(360, window.innerWidth - left - 16);
      setPlace({ wide: width >= WIDE_MIN, left, width });
    };
    requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' && rootRef.current ? new ResizeObserver(measure) : null;
    ro?.observe(rootRef.current);
    return () => { window.removeEventListener('resize', measure); ro?.disconnect(); };
  }, [rootRef]);

  // 検査項目は行ごと（レ・○を押した検査内容ごとではない）に覚える
  const cacheKey = (f) => [form?.id, machine?.maker, machine?.model, f.label, f.items ? 'row' : ''].join('|');
  const ctx = async (signal) => ({ machine, form, token: await getToken?.(), signal });
  const noteError = (e) => {
    if (e?.status === 429) return { text: COOL_MSG, soft: true };
    return { text: e?.message || String(e), soft: false };
  };

  // グループ（表題部／区分）の案内をまとめて用意する。問い合わせ中なら同じものを待つ
  const fetchGroup = (group) => {
    if (pending.current[group]) return pending.current[group];
    const root = rootRef.current;
    if (!root) return Promise.resolve();
    const all = group === 'head' ? headerFields(root) : sectionRows(root, group.slice(4));
    const fields = all.filter((f) => !cache.current[cacheKey(f)]);
    if (!fields.length) return Promise.resolve();
    const p = (async () => {
      const map = await aiFieldHelpBatch({ fields, kind: group === 'head' ? 'header' : 'rows', ...(await ctx()) });
      fields.forEach((f) => { if (map[f.label]) cache.current[cacheKey(f)] = map[f.label]; });
      saveCache(cache.current);
    })().finally(() => { delete pending.current[group]; });
    pending.current[group] = p;
    return p;
  };

  // 欄の案内を表示する（まとめての答えを使う。表題部で漏れた欄だけ個別に聞く）
  const show = async (f) => {
    const key = cacheKey(f);
    const hit = cache.current[key];
    if (hit) { setText(hit); return; }
    retryRef.current = () => show(f);
    setBusy(true);
    setError(null);
    try {
      await fetchGroup(groupOf(f));
      let out = cache.current[key];
      if (!out && groupOf(f) === 'head') {
        out = await aiFieldHelp({ field: f, ...(await ctx()) });
        if (out) { cache.current[key] = out; saveCache(cache.current); }
      }
      if (fieldRef.current === f) setText(out || '');
    } catch (e) {
      const err = noteError(e);
      if (fieldRef.current === f) setError(err);
    } finally {
      if (fieldRef.current === f) setBusy(false);
    }
  };

  // 質問欄から聞く（1回ずつの問い合わせ）
  const ask = async (f, q) => {
    retryRef.current = () => ask(f, q);
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setError(null);
    try {
      const out = await aiFieldHelp({ field: f, question: q, ...(await ctx(c.signal)) });
      if (!c.signal.aborted) setText(out);
    } catch (e) {
      if (e.name !== 'AbortError') setError(noteError(e));
    } finally {
      if (ctrl.current === c) setBusy(false);
    }
  };

  const visible = place.wide || open;

  // カーソルの移動を見張る（狭い画面でガイドを閉じている間は見ない）
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !visible) return undefined;
    let lastKey = '';
    const onFocus = (e) => {
      const f = describeField(e.target);
      if (!f) return;
      // ボタンはクリックとフォーカスの両方で呼ばれるので、同じ欄の続けての呼び出しは無視する
      const key = `${cacheKey(f)}|${f.item || ''}`;
      if (e.type === 'click' && key === lastKey) return;
      lastKey = key;
      fieldRef.current = f;
      setField(f);
      setQuestion('');
      setError(null);
      setBusy(false);
      ctrl.current?.abort();
      retryRef.current = null;
      setText(cache.current[cacheKey(f)] || '');
    };
    // ボタン（検査内容のレ・○）は Safari ではクリックしてもフォーカスが来ないので click も見る
    const onClick = (e) => { if (e.target.closest('button[data-ai-item]')) onFocus({ type: 'click', target: e.target.closest('button') }); };
    root.addEventListener('focusin', onFocus);
    root.addEventListener('click', onClick);
    return () => { root.removeEventListener('focusin', onFocus); root.removeEventListener('click', onClick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootRef, visible, form?.id, machine?.maker, machine?.model]);

  useEffect(() => () => ctrl.current?.abort(), []);

  // ブラウザの Gemini で調べる：質問文をコピーして Gemini を新しいタブで開く（APIの無料枠は使わない）
  const openGemini = () => {
    const root = rootRef.current;
    if (!root) return;
    const p = buildWebPrompt(root, machine, form, onlyBlank);
    window.open('https://gemini.google.com/app', '_blank', 'noopener');
    setWeb({ ...p, copied: null });
    navigator.clipboard?.writeText(p.text)
      .then(() => setWeb((w) => w && { ...w, copied: true }))
      .catch(() => setWeb((w) => w && { ...w, copied: false }));
  };

  const submitQuestion = (e) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    ask(field || { label: '記録表全体' }, q);
  };

  const base = baseGuide(field);
  const body = (
    <>
      <div className="ai-guide-head">
        <b>記入ガイド</b>
        <span className="tk-spacer" />
        {!place.wide && <button type="button" className="ai-guide-close" onClick={() => setOpen(false)} aria-label="閉じる">×</button>}
      </div>
      <div className="ai-guide-web">
        <button type="button" className="tk-btn small primary" onClick={openGemini}>Geminiで検査項目をまとめて調べる</button>
        <label className="tk-muted small"><input type="checkbox" checked={onlyBlank} onChange={(e) => setOnlyBlank(e.target.checked)} /> 未記入の項目だけ</label>
        {web && (
          <p className="tk-muted small">
            {web.copied === false
              ? 'コピーできませんでした。下の文を選んでコピーし、Geminiに貼り付けてください。'
              : `${web.count}項目の質問文をコピーしました。開いたGeminiの入力欄に貼り付け（Ctrl+V／長押し→ペースト）て送信してください。`}
          </p>
        )}
        {web?.copied === false && <textarea className="ai-guide-web-text" readOnly rows={5} value={web.text} onFocus={(e) => e.target.select()} />}
      </div>
      {!field ? (
        <p className="tk-muted small">入力欄や検査内容にカーソルを合わせると、書き方をここに表示します。</p>
      ) : (
        <>
          <p className="ai-guide-field">{field.label}{field.item ? `／${field.item}` : ''}</p>
          {base && <div className="ai-guide-text">{base}</div>}
          <div className="ai-guide-ai">
              <p className="ai-guide-ai-label">AI（{machine?.model || 'この機械'}向け）</p>
              {!busy && !text && !error && (
                <button type="button" className="tk-btn small" onClick={() => show(field)}>
                  {field.items ? `AIに聞く（「${field.section || 'この区分'}」の項目をまとめて）` : 'AIに聞く（表題部の欄をまとめて）'}
                </button>
              )}
              {busy && <p className="tk-muted small">{field.items ? `「${field.section || 'この区分'}」の項目をまとめて準備中…` : '考え中…'}</p>}
              {error && <p className={error.soft ? 'tk-muted small' : 'tk-warn'}>{error.text}</p>}
              {error && !busy && retryRef.current && (
                <button type="button" className="tk-btn small" onClick={() => retryRef.current?.()}>もう一度</button>
              )}
              {!busy && text && <div className="ai-guide-text">{text}</div>}
          </div>
        </>
      )}
      <form className="ai-guide-ask" onSubmit={submitQuestion}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={field ? 'この欄について AI に質問' : 'AI に質問'} />
        <button type="submit" className="tk-btn small" disabled={busy || !question.trim()}>聞く</button>
      </form>
      <p className="ai-guide-foot">案内は目安です。数値は銘板・取扱説明書で確認してください。</p>
    </>
  );

  if (place.wide) {
    return <aside className="ai-guide no-print" style={{ left: place.left, width: place.width }}>{body}</aside>;
  }
  return open
    ? <aside className="ai-guide sheet no-print">{body}</aside>
    : <button type="button" className="ai-guide-fab no-print" onClick={() => setOpen(true)} aria-label="記入ガイドを開く">?</button>;
}
