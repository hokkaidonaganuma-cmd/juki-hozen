import { useEffect, useRef, useState } from 'react';
import { aiFieldHelp, aiFieldHelpBatch } from './ai.js';
import { baseGuide } from './fieldGuide.js';

// 記入ガイド：記録表の入力中、カーソルを合わせた欄の書き方を右側（狭い画面では右下）に表示する。
// ・基本の説明（fieldGuide.js）はAIを待たずにすぐ出す
// ・その型式向けの案内はAIが下に追加する。表題部は記録表を開いたときに1回でまとめて用意しておく
// ・AIの案内は端末に覚えておき、同じ欄では聞き直さない（料金と待ち時間を抑えるため）

const CACHE_KEY = 'tk-ai-help-v1';
const ON_KEY = 'tk-ai-guide-on';
const CACHE_MAX = 300;
const DELAY_MS = 400; // カーソルが止まってから聞くまでの待ち時間
const PREFETCH_DELAY_MS = 600; // 記録表を開いてから表題部をまとめて聞くまでの待ち時間
const WIDE_MIN = 230; // 右の空きがこれ以上なら横に置く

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

export default function AiGuide({ rootRef, machine, form, getToken }) {
  const [on, setOn] = useState(() => store.get(ON_KEY, '1') === '1');
  const [open, setOpen] = useState(false); // 狭い画面で開いているか
  const [field, setField] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [place, setPlace] = useState({ wide: false, left: 0, width: 0 });
  const cache = useRef(loadCache());
  const timer = useRef(0);
  const ctrl = useRef(null);
  const fieldRef = useRef(null);
  const batchRef = useRef(null); // まとめて用意している最中の Promise
  const waitingRef = useRef(null); // まとめての結果を待っている欄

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

  const cacheKey = (f) => [form?.id, machine?.maker, machine?.model, f.label, f.item || ''].join('|');
  const ctx = async (signal) => ({ machine, form, token: await getToken?.(), signal });

  const lastAsk = useRef(null);
  const ask = async (f, q) => {
    lastAsk.current = { f, q };
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setError('');
    try {
      const out = await aiFieldHelp({ field: f, question: q, ...(await ctx(c.signal)) });
      if (c.signal.aborted) return;
      setText(out);
      if (!q) { cache.current[cacheKey(f)] = out; saveCache(cache.current); }
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || String(e));
    } finally {
      if (ctrl.current === c) setBusy(false);
    }
  };

  const visible = place.wide || open;

  // 記録表を開いたら、表題部の欄の案内を1回の問い合わせでまとめて用意しておく
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !on || !visible) return undefined;
    const c = new AbortController();
    const t = setTimeout(async () => {
      const fields = headerFields(root).filter((f) => !cache.current[cacheKey(f)]);
      if (!fields.length) return;
      const p = (async () => {
        try {
          const map = await aiFieldHelpBatch({ fields, ...(await ctx(c.signal)) });
          fields.forEach((f) => { if (map[f.label]) cache.current[cacheKey(f)] = map[f.label]; });
          saveCache(cache.current);
        } catch { /* まとめて用意できなくても、欄ごとの問い合わせで補う */ }
      })();
      batchRef.current = p;
      await p;
      if (batchRef.current === p) batchRef.current = null;
      // まとめての結果を待っていた欄があれば表示を更新（用意できなかった欄は個別に聞く）
      const cur = fieldRef.current;
      if (!c.signal.aborted && cur && waitingRef.current === cur) {
        waitingRef.current = null;
        const hit = cache.current[cacheKey(cur)];
        if (hit) { setText(hit); setBusy(false); } else ask(cur);
      }
    }, PREFETCH_DELAY_MS);
    return () => { clearTimeout(t); c.abort(); batchRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootRef, on, visible, form?.id, machine?.maker, machine?.model]);

  // カーソルの移動を見張る（狭い画面でガイドを閉じている間は見ない）
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !visible) return undefined;
    let lastKey = '';
    const onFocus = (e) => {
      const f = describeField(e.target);
      if (!f) return;
      // ボタンはクリックとフォーカスの両方で呼ばれるので、同じ欄の続けての呼び出しは無視する
      const key = cacheKey(f);
      if (e.type === 'click' && key === lastKey) return;
      lastKey = key;
      fieldRef.current = f;
      setField(f);
      setQuestion('');
      setError('');
      clearTimeout(timer.current);
      ctrl.current?.abort();
      lastAsk.current = null;
      waitingRef.current = null;
      setBusy(false);
      const hit = cache.current[key];
      setText(hit || '');
      if (hit || !on) return;
      // 表題部はまとめて用意している最中ならそれを待つ（同じことを二重に聞かない）
      if (!f.item && batchRef.current) { waitingRef.current = f; setBusy(true); return; }
      timer.current = setTimeout(() => ask(f), DELAY_MS);
    };
    // ボタン（検査内容のレ・○）は Safari ではクリックしてもフォーカスが来ないので click も見る
    const onClick = (e) => { if (e.target.closest('button[data-ai-item]')) onFocus({ type: 'click', target: e.target.closest('button') }); };
    root.addEventListener('focusin', onFocus);
    root.addEventListener('click', onClick);
    return () => { root.removeEventListener('focusin', onFocus); root.removeEventListener('click', onClick); clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootRef, on, visible, form?.id, machine?.maker, machine?.model]);

  useEffect(() => () => ctrl.current?.abort(), []);

  const toggle = () => {
    const next = !on;
    setOn(next);
    store.set(ON_KEY, next ? '1' : '0');
    if (!next) { ctrl.current?.abort(); clearTimeout(timer.current); setBusy(false); }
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
        <span className="tk-muted small">AI</span>
        <button type="button" className={`ai-guide-switch ${on ? 'on' : ''}`} onClick={toggle} aria-pressed={on}>{on ? 'ON' : 'OFF'}</button>
        {!place.wide && <button type="button" className="ai-guide-close" onClick={() => setOpen(false)} aria-label="閉じる">×</button>}
      </div>
      {!field ? (
        <p className="tk-muted small">入力欄や検査内容にカーソルを合わせると、書き方をここに表示します。</p>
      ) : (
        <>
          <p className="ai-guide-field">{field.label}{field.item ? `／${field.item}` : ''}</p>
          {base && <div className="ai-guide-text">{base}</div>}
          {on && (busy || text || error) && (
            <div className="ai-guide-ai">
              <p className="ai-guide-ai-label">AI（{machine?.model || 'この機械'}向け）</p>
              {busy && <p className="tk-muted small">考え中…</p>}
              {error && <p className="tk-warn">{error}</p>}
              {error && !busy && lastAsk.current && (
                <button type="button" className="tk-btn small" onClick={() => ask(lastAsk.current.f, lastAsk.current.q)}>もう一度</button>
              )}
              {!busy && text && <div className="ai-guide-text">{text}</div>}
            </div>
          )}
          {!on && !base && <p className="tk-muted small">AI が OFF のため、この欄の説明はありません。</p>}
        </>
      )}
      {on && (
        <form className="ai-guide-ask" onSubmit={submitQuestion}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={field ? 'この欄について AI に質問' : 'AI に質問'} />
          <button type="submit" className="tk-btn small" disabled={busy || !question.trim()}>聞く</button>
        </form>
      )}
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
