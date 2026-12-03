import { useEffect, useRef, useState } from 'react';
import { aiFieldHelp } from './ai.js';

// 記入ガイド：記録表の入力中、カーソルを合わせた欄の書き方をAIが右側（狭い画面では右下）に表示する。
// 同じ欄の案内は端末に覚えておき、もう一度AIに聞かない（料金と待ち時間を抑えるため）。

const CACHE_KEY = 'tk-ai-help-v1';
const ON_KEY = 'tk-ai-guide-on';
const CACHE_MAX = 200;
const DELAY_MS = 800; // カーソルが止まってから聞くまでの待ち時間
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

  const cacheKey = (f) => [form?.id, machine?.maker, machine?.model, f.label, f.item].join('|');

  const lastAsk = useRef(null);
  const ask = async (f, q) => {
    lastAsk.current = { f, q };
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setError('');
    try {
      const out = await aiFieldHelp({ machine, form, field: f, question: q, token: await getToken?.(), signal: c.signal });
      if (c.signal.aborted) return;
      setText(out);
      if (!q) { cache.current[cacheKey(f)] = out; saveCache(cache.current); }
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || String(e));
    } finally {
      if (ctrl.current === c) setBusy(false);
    }
  };

  // カーソルの移動を見張る（狭い画面でガイドを閉じている間は聞かない）
  const visible = place.wide || open;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !on || !visible) return undefined;
    let lastKey = '';
    const onFocus = (e) => {
      const f = describeField(e.target);
      if (!f) return;
      // ボタンはクリックとフォーカスの両方で呼ばれるので、同じ欄の続けての呼び出しは無視する
      const key = cacheKey(f);
      if (e.type === 'click' && key === lastKey) return;
      lastKey = key;
      setField(f);
      setQuestion('');
      setError('');
      clearTimeout(timer.current);
      const hit = cache.current[key];
      if (hit) { ctrl.current?.abort(); setBusy(false); setText(hit); return; }
      setText('');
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

  const body = (
    <>
      <div className="ai-guide-head">
        <b>AI記入ガイド</b>
        <span className="tk-spacer" />
        <button type="button" className={`ai-guide-switch ${on ? 'on' : ''}`} onClick={toggle} aria-pressed={on}>{on ? 'ON' : 'OFF'}</button>
        {!place.wide && <button type="button" className="ai-guide-close" onClick={() => setOpen(false)} aria-label="閉じる">×</button>}
      </div>
      {!on ? (
        <p className="tk-muted small">OFF の間はAIに問い合わせません。</p>
      ) : !field ? (
        <p className="tk-muted small">入力欄や検査内容にカーソルを合わせると、書き方をここに表示します。</p>
      ) : (
        <>
          <p className="ai-guide-field">{field.label}{field.item ? `／${field.item}` : ''}</p>
          {busy && <p className="tk-muted small">考え中…</p>}
          {error && <p className="tk-warn">{error}</p>}
          {error && !busy && lastAsk.current && (
            <button type="button" className="tk-btn small" onClick={() => ask(lastAsk.current.f, lastAsk.current.q)}>もう一度</button>
          )}
          {!busy && text && <div className="ai-guide-text">{text}</div>}
        </>
      )}
      {on && (
        <form className="ai-guide-ask" onSubmit={submitQuestion}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={field ? 'この欄について質問' : '質問を入力'} />
          <button type="submit" className="tk-btn small" disabled={busy || !question.trim()}>聞く</button>
        </form>
      )}
      <p className="ai-guide-foot">AIの案内は目安です。数値は銘板・取扱説明書で確認してください。</p>
    </>
  );

  if (place.wide) {
    return <aside className="ai-guide no-print" style={{ left: place.left, width: place.width }}>{body}</aside>;
  }
  return open
    ? <aside className="ai-guide sheet no-print">{body}</aside>
    : <button type="button" className="ai-guide-fab no-print" onClick={() => setOpen(true)}>AI</button>;
}
