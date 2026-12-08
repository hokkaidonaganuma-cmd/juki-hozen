import React, { useState, useEffect, useMemo, useCallback } from "react";
import * as api from "../api";
import { supabase } from "../supabaseClient";
import TokkenApp from "../tokken/TokkenApp.jsx";
import { createSupabaseStore } from "../tokken/storage.js";

// 特定自主検査記録表（Supabaseに保存）
const tokkenStore = createSupabaseStore(supabase, () => api.getWorkspace().ownerId);
import {
  Hanko,
  Overlay,
  Field,
  PhotoUploadField,
  EditableSelect,
  ContentPicker,
  MasterListEditor,
  MasterContentEditor,
  TONES,
  fmtDate,
  fmtEraDate,
  fmtEraYM,
  daysUntil,
  latestRecord,
  getStatus,
  formatContentItem,
} from "./ui";

const todayStr = () => new Date().toISOString().slice(0, 10);
function byKanriNo(list) {
  const normalize = (s) => s.replace(/[-_\s]/g, "");
  return [...list].sort((a, b) =>
    normalize(a.kanri_no).localeCompare(normalize(b.kanri_no), "ja", { numeric: true, sensitivity: "base" })
  );
}
// 日付欄のどこをクリックしてもカレンダーを開く（未対応ブラウザでは通常の入力のまま）
function openDatePicker(e) {
  try {
    e.currentTarget.showPicker?.();
  } catch {}
}

/* ------------------------- Add Machine Modal ------------------------ */
function AddMachineModal({ onClose, onSave, existingNos, kishuOptions, makerOptions, onAddKishu, onAddMaker }) {
  const [form, setForm] = useState({
    kanriNo: "",
    kishu: "",
    maker: "",
    katashiki: "",
    chassisNo: "",
    purchaseDate: "",
    firstReg: "",
    cycle: 365,
    hours: 0,
    nextLegalDate: "",
    shakenDate: "",
  });
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const isWheelLoader = form.kishu === "ホイールローダー";

  const handlePhotoSelected = (file) => {
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };

  const submit = async () => {
    const no = form.kanriNo.trim();
    if (!no) return setError("管理番号を入力してください。");
    if (existingNos.includes(no)) return setError(`管理番号「${no}」は既に登録されています。`);
    if (!form.kishu) return setError("機種名を選択してください。");
    if (!form.maker) return setError("メーカーを選択してください。");
    setError("");
    setSaving(true);
    try {
      let photo_url = null;
      if (photoFile) photo_url = await api.uploadPhoto(photoFile, "machines");
      await onSave({
        kanri_no: no,
        kishu: form.kishu,
        maker: form.maker,
        katashiki: form.katashiki.trim(),
        chassis_no: form.chassisNo.trim(),
        purchase_date: form.purchaseDate || null,
        first_registration: form.firstReg ? `${form.firstReg}-01` : null,
        cycle_days: Number(form.cycle) || 365,
        hours: Number(form.hours) || 0,
        next_legal_date: form.nextLegalDate || null,
        shaken_date: isWheelLoader ? form.shakenDate || null : null,
        photo_url,
      });
    } catch (err) {
      setError(err.message || "登録に失敗しました。");
      setSaving(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="sheet-head">
        <h2>新規機械登録</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">×</button>
      </div>
      <div className="sheet-body">
        <Field label="管理番号" required>
          <input className="input" autoFocus placeholder="例：K-003" value={form.kanriNo} onChange={set("kanriNo")} />
        </Field>
        <div className="grid-2">
          <Field label="機種名" required>
            <EditableSelect value={form.kishu} onChange={(v) => setForm((f) => ({ ...f, kishu: v }))} options={kishuOptions} onAddOption={onAddKishu} placeholder="機種を選択" />
          </Field>
          <Field label="メーカー" required>
            <EditableSelect value={form.maker} onChange={(v) => setForm((f) => ({ ...f, maker: v }))} options={makerOptions} onAddOption={onAddMaker} placeholder="メーカーを選択" />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="型式">
            <input className="input" placeholder="例：PC128USLC-11" value={form.katashiki} onChange={set("katashiki")} />
          </Field>
          <Field label="車台番号">
            <input className="input" placeholder="例：12345678" value={form.chassisNo} onChange={set("chassisNo")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="購入年月日">
            <input type="date" className="input" value={form.purchaseDate} onChange={set("purchaseDate")} />
          </Field>
          <Field label="初年度登録（年月）">
            <input type="month" className="input" value={form.firstReg} onChange={set("firstReg")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="点検周期（日）">
            <input type="number" min="1" className="input" value={form.cycle} onChange={set("cycle")} />
          </Field>
          <Field label="現在の稼働時間（h）">
            <input type="number" min="0" className="input" value={form.hours} onChange={set("hours")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="次回特定自主検査予定日">
            <input type="date" className="input" value={form.nextLegalDate} onChange={set("nextLegalDate")} />
          </Field>
          {isWheelLoader && (
            <Field label="次回車検日">
              <input type="date" className="input" value={form.shakenDate} onChange={set("shakenDate")} />
            </Field>
          )}
        </div>
        <PhotoUploadField label="写真" previewUrl={photoPreview} onFileSelected={handlePhotoSelected} onRemove={() => { setPhotoFile(null); setPhotoPreview(""); }} />
        {error && <p className="error-text">{error}</p>}
      </div>
      <div className="sheet-foot">
        <button className="btn btn-ghost" onClick={onClose}>取消</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>
          {saving ? "登録中…" : "台帳に登録する"}
        </button>
      </div>
    </Overlay>
  );
}

/* ------------------------- Edit Machine Modal ------------------------ */
function EditMachineModal({ machine, onClose, onSave, existingNos, kishuOptions, makerOptions, onAddKishu, onAddMaker }) {
  const [form, setForm] = useState({
    kanriNo: machine.kanri_no,
    kishu: machine.kishu || "",
    maker: machine.maker || "",
    katashiki: machine.katashiki || "",
    chassisNo: machine.chassis_no || "",
    purchaseDate: machine.purchase_date || "",
    firstReg: machine.first_registration ? machine.first_registration.slice(0, 7) : "",
    cycle: machine.cycle_days,
    hours: machine.hours,
    nextLegalDate: machine.next_legal_date || "",
    shakenDate: machine.shaken_date || "",
  });
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(machine.photo_url || "");
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const isWheelLoader = form.kishu === "ホイールローダー";

  const handlePhotoSelected = (file) => {
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setPhotoRemoved(false);
  };

  const handleRemovePhoto = () => {
    setPhotoFile(null);
    setPhotoPreview("");
    setPhotoRemoved(true);
  };

  const submit = async () => {
    const no = form.kanriNo.trim();
    if (!no) return setError("管理番号を入力してください。");
    if (no !== machine.kanri_no && existingNos.includes(no)) return setError(`管理番号「${no}」は既に登録されています。`);
    if (!form.kishu) return setError("機種名を選択してください。");
    if (!form.maker) return setError("メーカーを選択してください。");
    setError("");
    setSaving(true);
    try {
      let photo_url = machine.photo_url || null;
      if (photoFile) photo_url = await api.uploadPhoto(photoFile, "machines");
      else if (photoRemoved) photo_url = null;
      await onSave({
        kanri_no: no,
        kishu: form.kishu,
        maker: form.maker,
        katashiki: form.katashiki.trim(),
        chassis_no: form.chassisNo.trim(),
        purchase_date: form.purchaseDate || null,
        first_registration: form.firstReg ? `${form.firstReg}-01` : null,
        cycle_days: Number(form.cycle) || 365,
        hours: Number(form.hours) || 0,
        next_legal_date: form.nextLegalDate || null,
        shaken_date: isWheelLoader ? form.shakenDate || null : null,
        photo_url,
      });
    } catch (err) {
      setError(err.message || "更新に失敗しました。");
      setSaving(false);
    }
  };

  return (
    <Overlay onClose={onClose}>
      <div className="sheet-head">
        <h2>機械情報の編集</h2>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">×</button>
      </div>
      <div className="sheet-body">
        <Field label="管理番号" required>
          <input className="input" autoFocus value={form.kanriNo} onChange={set("kanriNo")} />
        </Field>
        <div className="grid-2">
          <Field label="機種名" required>
            <EditableSelect value={form.kishu} onChange={(v) => setForm((f) => ({ ...f, kishu: v }))} options={kishuOptions} onAddOption={onAddKishu} placeholder="機種を選択" />
          </Field>
          <Field label="メーカー" required>
            <EditableSelect value={form.maker} onChange={(v) => setForm((f) => ({ ...f, maker: v }))} options={makerOptions} onAddOption={onAddMaker} placeholder="メーカーを選択" />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="型式">
            <input className="input" placeholder="例：PC128USLC-11" value={form.katashiki} onChange={set("katashiki")} />
          </Field>
          <Field label="車台番号">
            <input className="input" placeholder="例：12345678" value={form.chassisNo} onChange={set("chassisNo")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="購入年月日">
            <input type="date" className="input" value={form.purchaseDate} onChange={set("purchaseDate")} />
          </Field>
          <Field label="初年度登録（年月）">
            <input type="month" className="input" value={form.firstReg} onChange={set("firstReg")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="点検周期（日）">
            <input type="number" min="1" className="input" value={form.cycle} onChange={set("cycle")} />
          </Field>
          <Field label="現在の稼働時間（h）">
            <input type="number" min="0" className="input" value={form.hours} onChange={set("hours")} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="次回特定自主検査予定日">
            <input type="date" className="input" value={form.nextLegalDate} onChange={set("nextLegalDate")} />
          </Field>
          {isWheelLoader && (
            <Field label="次回車検日">
              <input type="date" className="input" value={form.shakenDate} onChange={set("shakenDate")} />
            </Field>
          )}
        </div>
        <PhotoUploadField label="写真" previewUrl={photoPreview} onFileSelected={handlePhotoSelected} onRemove={handleRemovePhoto} />
        {error && <p className="error-text">{error}</p>}
      </div>
      <div className="sheet-foot">
        <button className="btn btn-ghost" onClick={onClose}>取消</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>
          {saving ? "更新中…" : "更新する"}
        </button>
      </div>
    </Overlay>
  );
}

/* ------------------------- Add Record Modal ------------------------- */
function AddRecordModal({ machine, onClose, onSave, contentOptions, onAddContentOption, workerOptions, onAddWorker }) {
  const [form, setForm] = useState({
    date: todayStr(),
    worker: "",
    hours: machine.hours || 0,
    legalDate: "",
    memo: "",
  });
  const [contentItems, setContentItems] = useState([]);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const handlePhotoSelected = (file) => {
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };


  const submit = async () => {
    if (!form.date) return setError("整備日を入力してください。");
    if (!form.worker) return setError("実施者を選択してください。");
    if (contentItems.length === 0) return setError("整備内容を1つ以上選択してください。");
    setError("");
    setSaving(true);
    try {
      let photo_url = null;
      if (photoFile) photo_url = await api.uploadPhoto(photoFile, "records");
      await onSave({
        machine_id: machine.id,
        date: form.date,
        worker: form.worker,
        hours: Number(form.hours) || 0,
        content: contentItems,
        next_date: null,
        legal_date: form.legalDate || null,
        memo: form.memo.trim(),
        photo_url,
      });
    } catch (err) {
      setError(err.message || "登録に失敗しました。");
      setSaving(false);
    }
  };

  return (
    <Overlay onClose={onClose} wide>
      <div className="sheet-head">
        <div>
          <p className="tag-mini">{machine.kanri_no}</p>
          <h2>整備記録の追加</h2>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">×</button>
      </div>
      <div className="sheet-body">
        <div className="grid-2">
          <Field label="整備日" required>
            <input type="date" className="input" value={form.date} onChange={set("date")} />
          </Field>
          <Field label="実施者" required>
            <EditableSelect value={form.worker} onChange={(v) => setForm((f) => ({ ...f, worker: v }))} options={workerOptions} onAddOption={onAddWorker} placeholder="実施者を選択" />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="稼働時間（h）">
            <input type="number" min="0" className="input" value={form.hours} onChange={set("hours")} />
          </Field>
          <Field label="次回特定自主検査予定日">
            <input type="date" className="input" value={form.legalDate} onChange={set("legalDate")} onClick={openDatePicker} />
          </Field>
        </div>
        <Field label="整備内容" required>
          <ContentPicker options={contentOptions} onAddOption={onAddContentOption} selected={contentItems} onChange={setContentItems} />
        </Field>
        <div className="grid-2">
          <PhotoUploadField label="写真" previewUrl={photoPreview} onFileSelected={handlePhotoSelected} onRemove={() => { setPhotoFile(null); setPhotoPreview(""); }} />
          <Field label="メモ">
            <textarea className="input memo-input" rows={4} value={form.memo} onChange={set("memo")} placeholder="気づいた点・申し送りなど" />
          </Field>
        </div>
        {error && <p className="error-text">{error}</p>}
      </div>
      <div className="sheet-foot">
        <button className="btn btn-ghost" onClick={onClose}>取消</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>
          {saving ? "登録中…" : "記録を追加する"}
        </button>
      </div>
    </Overlay>
  );
}

/* ------------------------- Edit Record Modal ------------------------- */
function EditRecordModal({ machine, record, onClose, onSave, contentOptions, onAddContentOption, workerOptions, onAddWorker }) {
  const [form, setForm] = useState({
    date: record.date,
    worker: record.worker,
    hours: record.hours,
    legalDate: record.legal_date || "",
    memo: record.memo || "",
  });
  const [contentItems, setContentItems] = useState(record.content || []);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(record.photo_url || "");
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const handlePhotoSelected = (file) => {
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setPhotoRemoved(false);
  };

  const handleRemovePhoto = () => {
    setPhotoFile(null);
    setPhotoPreview("");
    setPhotoRemoved(true);
  };

  const submit = async () => {
    if (!form.date) return setError("整備日を入力してください。");
    if (!form.worker) return setError("実施者を選択してください。");
    if (contentItems.length === 0) return setError("整備内容を1つ以上選択してください。");
    setError("");
    setSaving(true);
    try {
      let photo_url = record.photo_url || null;
      if (photoFile) photo_url = await api.uploadPhoto(photoFile, "records");
      else if (photoRemoved) photo_url = null;
      await onSave({
        date: form.date,
        worker: form.worker,
        hours: Number(form.hours) || 0,
        content: contentItems,
        next_date: record.next_date || null,
        legal_date: form.legalDate || null,
        memo: form.memo.trim(),
        photo_url,
      });
    } catch (err) {
      setError(err.message || "更新に失敗しました。");
      setSaving(false);
    }
  };

  return (
    <Overlay onClose={onClose} wide>
      <div className="sheet-head">
        <div>
          <p className="tag-mini">{machine.kanri_no}</p>
          <h2>整備記録の編集</h2>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">×</button>
      </div>
      <div className="sheet-body">
        <div className="grid-2">
          <Field label="整備日" required>
            <input type="date" className="input" value={form.date} onChange={set("date")} />
          </Field>
          <Field label="実施者" required>
            <EditableSelect value={form.worker} onChange={(v) => setForm((f) => ({ ...f, worker: v }))} options={workerOptions} onAddOption={onAddWorker} placeholder="実施者を選択" />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="稼働時間（h）">
            <input type="number" min="0" className="input" value={form.hours} onChange={set("hours")} />
          </Field>
          <Field label="次回特定自主検査予定日">
            <input type="date" className="input" value={form.legalDate} onChange={set("legalDate")} onClick={openDatePicker} />
          </Field>
        </div>
        <Field label="整備内容" required>
          <ContentPicker options={contentOptions} onAddOption={onAddContentOption} selected={contentItems} onChange={setContentItems} />
        </Field>
        <div className="grid-2">
          <PhotoUploadField label="写真" previewUrl={photoPreview} onFileSelected={handlePhotoSelected} onRemove={handleRemovePhoto} />
          <Field label="メモ">
            <textarea className="input memo-input" rows={4} value={form.memo} onChange={set("memo")} placeholder="気づいた点・申し送りなど" />
          </Field>
        </div>
        {error && <p className="error-text">{error}</p>}
      </div>
      <div className="sheet-foot">
        <button className="btn btn-ghost" onClick={onClose}>取消</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>
          {saving ? "更新中…" : "更新する"}
        </button>
      </div>
    </Overlay>
  );
}

/* ------------------------------ Detail ------------------------------ */
// 今日から days 日後（YYYY-MM-DD・端末の日付）
function dateAfterDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function MachineDetail({ machine, onBack, onAddRecord, onEditRecord, onDeleteRecord, onEditMachine, onResetCycle }) {
  const status = getStatus(machine);
  const toneKey = Object.keys(TONES).find((k) => TONES[k] === status);
  const latest = latestRecord(machine);
  const records = machine.maintenance_records || [];
  const sortedRecords = [...records].sort((a, b) => (a.date < b.date ? 1 : -1));

  return (
    <div className="detail">
      <div className="detail-top-row">
        <button className="back-link" onClick={onBack}>← 一覧に戻る</button>
        {onEditMachine && <button className="btn btn-ghost btn-sm" onClick={onEditMachine}>機械情報を編集</button>}
      </div>

      <div className="detail-card">
        <div className="detail-card-top">
          {machine.photo_url ? (
            <img src={machine.photo_url} alt="" className="detail-photo" />
          ) : (
            <div className="detail-photo detail-photo-empty">写真なし</div>
          )}
          <div className="detail-card-top-info">
            <p className="tag-mini">管理番号</p>
            <h2 className="detail-no">{machine.kanri_no}</h2>
          </div>
          <Hanko tone={toneKey} size={64} />
        </div>

        <div className="detail-grid">
          <div><p className="dt">機種</p><p className="dd">{machine.kishu || "―"}</p></div>
          <div><p className="dt">メーカー</p><p className="dd">{machine.maker || "―"}</p></div>
          <div><p className="dt">型式</p><p className="dd">{machine.katashiki || "―"}</p></div>
          <div><p className="dt">車台番号</p><p className="dd">{machine.chassis_no || "―"}</p></div>
          <div><p className="dt">アワーメーター</p><p className="dd">{Number(machine.hours || 0).toLocaleString()}h</p></div>
          <div><p className="dt">点検周期</p><p className="dd">{machine.cycle_days}日ごと</p></div>
          <div>
            <p className="dt">現在の状態</p>
            <p className="dd" style={{ color: status.ink }}>{status.label}</p>
            {onResetCycle && (toneKey === "soon" || toneKey === "due") && (
              <button
                type="button"
                className="btn btn-ghost btn-sm reset-cycle-btn"
                onClick={() => {
                  const days = Number(machine.cycle_days) || 365;
                  const next = dateAfterDays(days);
                  const ok = window.confirm(
                    `点検間隔をリセットします。\n\n次回特定自主検査予定：${machine.next_legal_date ? fmtDate(machine.next_legal_date) : "―"} → ${fmtDate(next)}（今日から${days}日後）\n\n点検・整備をしなくてよい場合だけ使ってください。よろしいですか？`
                  );
                  if (ok) onResetCycle(next);
                }}
              >
                点検間隔をリセット
              </button>
            )}
          </div>
        </div>

        {/* 日付まわり（購入・初年度登録・最終整備・次回特定自主検査）をひとまとめに */}
        <div className="detail-dates">
          <p className="detail-dates-title">日付</p>
          <div className="detail-dates-grid">
          <div><p className="dt">購入年月日</p><p className="dd">{machine.purchase_date ? fmtDate(machine.purchase_date) : "―"}</p></div>
          <div><p className="dt">初年度登録</p><p className="dd">{machine.first_registration ? fmtEraYM(machine.first_registration) : "―"}</p></div>
          <div><p className="dt">最終整備日</p><p className="dd">{latest ? fmtDate(latest.date) : "未整備"}</p></div>
          <div>
            <p className="dt">次回特定自主検査予定</p>
            <p className="dd" style={{ color: machine.next_legal_date && daysUntil(machine.next_legal_date) < 0 ? TONES.due.ink : undefined }}>
              {machine.next_legal_date ? fmtDate(machine.next_legal_date) : "―"}
            </p>
          </div>
          {machine.kishu === "ホイールローダー" && (
            <div>
              <p className="dt">次回車検日</p>
              <p className="dd" style={{ color: machine.shaken_date && daysUntil(machine.shaken_date) < 0 ? TONES.due.ink : undefined }}>
                {machine.shaken_date ? fmtDate(machine.shaken_date) : "―"}
              </p>
            </div>
          )}
          </div>
        </div>
      </div>

      <div className="history-head">
        <h3>整備履歴</h3>
        {onAddRecord && <button className="btn btn-primary btn-sm" onClick={onAddRecord}>＋ 整備記録を追加</button>}
      </div>

      {sortedRecords.length === 0 ? (
        <div className="empty-panel">
          <p>まだ整備記録がありません。</p>
          <p className="empty-sub">最初の記録を追加すると、ここに履歴が並びます。</p>
        </div>
      ) : (
        <div className="record-list">
          {sortedRecords.map((r) => {
            const overdue = r.next_date && daysUntil(r.next_date) < 0;
            const legalOverdue = r.legal_date && daysUntil(r.legal_date) < 0;
            return (
              <div className="record-row" key={r.id}>
                <div className="record-row-head">
                  <div className="record-date">{fmtDate(r.date)}</div>
                  {r.memo && <p className="record-memo">{r.memo}</p>}
                  <div className="record-row-actions">
                    {onEditRecord && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEditRecord(r)}>
                        編集
                      </button>
                    )}
                    {onDeleteRecord && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm btn-danger"
                      onClick={() => {
                        if (window.confirm(`${fmtDate(r.date)}の整備記録を削除しますか？\n元に戻せません。`)) {
                          onDeleteRecord(r);
                        }
                      }}
                    >
                      削除
                    </button>
                    )}
                  </div>
                </div>
                <div className="record-main">
                  {r.photo_url && (
                    <a href={r.photo_url} target="_blank" rel="noreferrer" className="record-photo-link">
                      <img src={r.photo_url} alt="整備写真" className="record-photo-thumb" />
                    </a>
                  )}
                  <div className="chip-row chip-row-static">
                    {(r.content || []).map((c, i) => (
                      <span className="chip chip-static" key={i}>{formatContentItem(c)}</span>
                    ))}
                  </div>
                  <p className="record-meta">
                    実施者：{r.worker}　稼働時間：{r.hours}h
                    {r.next_date && (
                      <>　次回点検：{fmtDate(r.next_date)}{overdue && <span className="overdue-flag">期限超過</span>}</>
                    )}
                  </p>
                  {r.legal_date && (
                    <p className="record-meta">
                      次回特定自主検査：{fmtDate(r.legal_date)}
                      {legalOverdue && <span className="overdue-flag">期限超過</span>}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------- List -------------------------------- */
function MachineRow({ machine, onOpen }) {
  const status = getStatus(machine);
  const toneKey = Object.keys(TONES).find((k) => TONES[k] === status);
  const latest = latestRecord(machine);
  return (
    <button className="row" onClick={() => onOpen(machine.id)}>
      <span className="row-id-group">
        <span className="row-photo-thumb">
          {machine.photo_url ? <img src={machine.photo_url} alt="" /> : <span className="row-photo-placeholder">機</span>}
        </span>
        <span className="row-tab">{machine.kanri_no}</span>
      </span>
      <span className="row-main">
        <span className="row-title">{machine.kishu || "（機種未登録）"}</span>
        <span className="row-sub">{[machine.maker, machine.katashiki].filter(Boolean).join(" ／ ") || "―"}</span>
        <span className="row-last">最終整備：{latest ? fmtDate(latest.date) : "未整備"}</span>
      </span>
      <MachineInfo machine={machine} />
      <span className="row-status">
        <Hanko tone={toneKey} size={34} />
        <span className="row-status-label" style={{ color: status.ink }}>{status.label}</span>
      </span>
    </button>
  );
}

/* 購入年月日・初年度登録・アワーメーター（＋extra の項目）をラベル付きで並べる */
function MachineInfo({ machine, extra = [] }) {
  const items = [
    { label: "購入年月日", value: machine.purchase_date ? fmtDate(machine.purchase_date) : "―" },
    { label: "初年度登録", value: machine.first_registration ? fmtEraYM(machine.first_registration) : "―" },
    { label: "アワーメーター", value: `${Number(machine.hours || 0).toLocaleString()}h` },
    ...extra,
  ];
  return (
    <span className="row-info">
      {items.map((it) => (
        <span className="row-info-cell" key={it.label}>
          <span className="row-info-label">
            {it.label}
            {it.expired && <span className="expired-flag">期限切れ</span>}
          </span>
          <span className={"row-info-value" + (it.expired ? " is-expired" : "")}>{it.value}</span>
        </span>
      ))}
    </span>
  );
}

// 車検満了日（あれば）と次回特定自主検査。期限切れには印を付ける
function deadlineItems(machine) {
  const legalExpired = machine.next_legal_date && daysUntil(machine.next_legal_date) < 0;
  const shakenExpired = machine.shaken_date && daysUntil(machine.shaken_date) < 0;
  return [
    ...(machine.shaken_date
      ? [{ label: "車検満了日", value: fmtEraDate(machine.shaken_date), expired: shakenExpired }]
      : []),
    {
      label: "次回特定自主検査",
      value: machine.next_legal_date ? fmtEraDate(machine.next_legal_date) : "未設定",
      expired: legalExpired,
    },
  ];
}

/* ------------------------- Machine search (any status) --------------------- */
function SearchResultRow({ machine, onSelect }) {
  const status = getStatus(machine);
  const toneKey = Object.keys(TONES).find((k) => TONES[k] === status);
  const legalExpired = machine.next_legal_date && daysUntil(machine.next_legal_date) < 0;
  const shakenExpired = machine.shaken_date && daysUntil(machine.shaken_date) < 0;
  return (
    <button
      type="button"
      className={"machine-search-result" + (legalExpired || shakenExpired ? " expired" : "")}
      onClick={() => onSelect(machine.id)}
    >
      <span className="row-id-group">
        <span className="row-photo-thumb">
          {machine.photo_url ? <img src={machine.photo_url} alt="" /> : <span className="row-photo-placeholder">機</span>}
        </span>
        <span className="row-tab">{machine.kanri_no}</span>
      </span>
      <span className="row-main">
        <span className="row-title">{machine.kishu || "（機種未登録）"}</span>
        <span className="row-sub">{[machine.maker, machine.katashiki].filter(Boolean).join(" ／ ") || "―"}</span>
      </span>
      <MachineInfo machine={machine} extra={deadlineItems(machine)} />
      <Hanko tone={toneKey} size={26} />
    </button>
  );
}

// 検索語に当てはまる機械か（管理番号・機種・メーカー・型式・車体番号・場所。空白区切りはすべて含むもの）
function matchesQuery(m, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [m.kanri_no, m.kishu, m.maker, m.katashiki, m.chassis_no, m.basho].join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

function MachineSearch({ machines, quickMakerOptions, onSelect, onAddMachine, query, setQuery, quickFilter, setQuickFilter }) {

  const namedMakers = useMemo(
    () => quickMakerOptions.map((o) => o.value).filter((v) => v !== "その他"),
    [quickMakerOptions]
  );

  const quickResults = useMemo(() => {
    if (!quickFilter) return [];
    if (quickFilter === "その他") return byKanriNo(machines.filter((m) => !namedMakers.includes(m.maker)));
    return byKanriNo(machines.filter((m) => m.maker === quickFilter));
  }, [machines, quickFilter, namedMakers]);

  const handleSelect = (id) => {
    onSelect(id);
    setQuery("");
    setQuickFilter(null);
  };

  return (
    <div className="machine-search">
      <div className="machine-search-top">
        <p className="machine-search-label">メンテナンス履歴を見る機械を検索</p>
        {onAddMachine && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onAddMachine}>
            ＋ 新規機械登録
          </button>
        )}
      </div>
      <input
        className="input"
        placeholder="管理番号・機種・メーカー・型式で検索"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setQuickFilter(null);
        }}
      />

      {quickMakerOptions.length > 0 && (
        <>
          <div className="quick-maker-row">
            {quickMakerOptions.map((o) => (
              <button
                type="button"
                key={o.id}
                className={"quick-maker-btn" + (quickFilter === o.value ? " active" : "")}
                onClick={() => {
                  setQuery("");
                  setQuickFilter((v) => (v === o.value ? null : o.value));
                }}
              >
                {o.value}
              </button>
            ))}
          </div>
          {quickFilter && (
            <div className="machine-search-results machine-search-results-all">
              <p className="machine-search-results-title">
                {quickFilter}の自社機械（{quickResults.length}台）
              </p>
              {quickResults.length === 0 ? (
                <p className="picker-hint">該当する機械がありません。</p>
              ) : (
                quickResults.map((m) => <SearchResultRow key={m.id} machine={m} onSelect={handleSelect} />)
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* --------------------------- Alert row (click to expand) ------------------- */
function AlertRow({ machine, onOpenDetail }) {
  const [expanded, setExpanded] = useState(false);
  const status = getStatus(machine);
  const toneKey = Object.keys(TONES).find((k) => TONES[k] === status);
  const latest = latestRecord(machine);
  const diff = machine.next_legal_date ? daysUntil(machine.next_legal_date) : null;
  const reason =
    diff === null ? "" : diff < 0 ? `期限を${Math.abs(diff)}日超過しています` : `あと${diff}日です`;

  return (
    <div className="alert-row">
      <div className="alert-row-main" role="button" tabIndex={0} onClick={() => onOpenDetail(machine.id)}>
        <span className="row-id-group">
          <span className="row-photo-thumb">
            {machine.photo_url ? <img src={machine.photo_url} alt="" /> : <span className="row-photo-placeholder">機</span>}
          </span>
          <span className="row-tab">{machine.kanri_no}</span>
        </span>
        <span className="row-main">
          <span className="row-title">{machine.kishu || "（機種未登録）"}</span>
          <span className="row-sub">{[machine.maker, machine.katashiki].filter(Boolean).join(" ／ ") || "―"}</span>
        </span>
        <MachineInfo machine={machine} extra={deadlineItems(machine)} />
      </div>
      <button
        type="button"
        className="alert-row-status"
        onClick={(e) => {
          e.stopPropagation();
          setExpanded((v) => !v);
        }}
      >
        <Hanko tone={toneKey} size={30} />
        <span className="row-status-label" style={{ color: status.ink }}>{status.label}</span>
        <span className="alert-row-caret">{expanded ? "点検内容を閉じる ▲" : "点検内容を見る ▼"}</span>
      </button>
      {expanded && (
        <div className="alert-row-detail">
          <p className="alert-row-reason">
            次回特定自主検査予定日：{machine.next_legal_date ? fmtDate(machine.next_legal_date) : "未設定"}
            {reason && <span className="overdue-flag">{reason}</span>}
          </p>
          {latest && latest.content && latest.content.length > 0 ? (
            <div className="chip-row chip-row-static">
              {latest.content.map((c, i) => (
                <span className="chip chip-static" key={i}>{formatContentItem(c)}</span>
              ))}
            </div>
          ) : (
            <p className="picker-hint">直近の整備内容の記録がありません。</p>
          )}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpenDetail(machine.id)}>
            詳細を見る
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------- Machine delete manager ----------------------- */
function MachineDeleteManager({ machines, onDelete }) {
  const sorted = byKanriNo(machines);
  return (
    <div className="master-card">
      <h3>登録済み機械の削除</h3>
      <p className="master-desc">
        削除すると、その機械の整備記録もすべて削除されます。元に戻せませんのでご注意ください。
      </p>
      <div className="master-list">
        {sorted.length === 0 && <p className="picker-hint">登録されている機械がありません。</p>}
        {sorted.map((m) => (
          <div className="master-row" key={m.id}>
            <span className="master-row-name">
              {m.kanri_no}
              <span className="account-id">
                {" "}
                （{m.kishu || "機種未登録"} ／ {m.maker || "―"}）
              </span>
            </span>
            <button
              type="button"
              className="master-remove"
              onClick={() => {
                if (
                  window.confirm(
                    `管理番号「${m.kanri_no}」を削除しますか？\nこの機械の整備記録もすべて削除され、元に戻せません。`
                  )
                ) {
                  onDelete(m.id);
                }
              }}
              aria-label={`${m.kanri_no}を削除`}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------- Branding settings -------------------------- */
/* ------------------------- AI判定（Gemini）のAPIキー ------------------------- */
/* ----------------------- Team members（メンバーと権限） ----------------------- */
const ROLE_OPTIONS = [
  { v: "admin", label: "管理者", desc: "機械の登録・編集・削除、マスタ編集、メンバー管理" },
  { v: "editor", label: "記入者", desc: "整備記録・特定自主検査の記入と編集だけ" },
  { v: "viewer", label: "閲覧のみ", desc: "見るだけ（変更できない）" },
];

function TeamSettings() {
  const [members, setMembers] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    api
      .fetchTeamMembers()
      .then(setMembers)
      .catch((err) =>
        setError(
          /team_members/.test(err.message || "")
            ? "メンバー管理を使うには、Supabase で supabase/team.sql を実行してください。"
            : err.message || "メンバーを読み込めませんでした。"
        )
      )
      .finally(() => setLoaded(true));

  useEffect(() => {
    load();
  }, []);

  const run = async (fn) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (err) {
      setError(err.message || "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const invite = () =>
    run(async () => {
      const v = email.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) throw new Error("メールアドレスを正しく入力してください。");
      await api.inviteTeamMember(v, role);
      setEmail("");
      await load();
      setMessage(`${v} を招待しました。その人がこのメールアドレスで新規登録（またはログイン）すると、この台帳が使えるようになります。`);
    });

  const changeRole = (m, r) =>
    run(async () => {
      await api.updateTeamMemberRole(m.email, r);
      setMembers((prev) => prev.map((x) => (x.email === m.email ? { ...x, role: r } : x)));
    });

  const remove = (m) => {
    if (!window.confirm(`${m.email} をメンバーから外しますか？この台帳を見られなくなります。`)) return;
    run(async () => {
      await api.removeTeamMember(m.email);
      setMembers((prev) => prev.filter((x) => x.email !== m.email));
    });
  };

  return (
    <div className="master-card">
      <h3>メンバーと権限</h3>
      <p className="master-desc">
        この台帳を使う人を、一人ずつ自分のメールアドレスで招待します。共有のログインをやめて、各自のログインに切り替えると、誰が何をできるかを分けられます。
      </p>
      <ul className="team-role-help">
        {ROLE_OPTIONS.map((o) => (
          <li key={o.v}><b>{o.label}</b>：{o.desc}</li>
        ))}
      </ul>
      {!loaded ? (
        <p className="picker-hint">読み込み中…</p>
      ) : members.length === 0 ? (
        <p className="picker-hint">まだメンバーはいません（今のログインは常に管理者です）。</p>
      ) : (
        <div className="team-list">
          {members.map((m) => (
            <div className="team-row" key={m.email}>
              <span className="team-email">
                {m.email}
                {!m.member_id && <span className="team-pending">招待中（未ログイン）</span>}
              </span>
              <select className="input team-role" value={m.role} disabled={busy} onChange={(e) => changeRole(m, e.target.value)}>
                {ROLE_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
              <button type="button" className="btn btn-ghost btn-sm btn-danger" disabled={busy} onClick={() => remove(m)}>外す</button>
            </div>
          ))}
        </div>
      )}
      <Field label="メンバーを招待">
        <div className="inline-add">
          <input
            className="input"
            type="email"
            placeholder="招待する人のメールアドレス"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
          <select className="input team-role" value={role} onChange={(e) => setRole(e.target.value)} disabled={busy}>
            {ROLE_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" onClick={invite} disabled={busy || !email.trim()}>
            招待
          </button>
        </div>
      </Field>
      <p className="picker-hint">
        招待された人は、ログイン画面の「新規登録」から、招待されたメールアドレスでアカウントを作ってください。ログインすると自動でこの台帳が開きます。
      </p>
      {message && <p className="success-text">{message}</p>}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

/* ----------------------- 期限のメール通知 ----------------------- */
function NotifySettings() {
  const [enabled, setEnabled] = useState(false);
  const [emails, setEmails] = useState("");
  const [gmailUser, setGmailUser] = useState("");
  const [pwHint, setPwHint] = useState("");
  const [pwInput, setPwInput] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .fetchNotifySettings()
      .then((s) => {
        setEnabled(!!s.enabled);
        setEmails(s.emails || "");
        setGmailUser(s.gmail_user || "");
        setPwHint(s.password_hint || "");
      })
      .catch((err) =>
        setError(
          /notify_settings/.test(err.message || "")
            ? "メール通知を使うには、Supabase で supabase/team.sql を実行してください。"
            : err.message || "設定を読み込めませんでした。"
        )
      )
      .finally(() => setLoaded(true));
  }, []);

  const run = async (fn) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (err) {
      setError(err.message || "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const list = emails.split(/[\s,、]+/).filter(Boolean);
  const save = () =>
    run(async () => {
      const bad = list.find((v) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v));
      if (bad) throw new Error(`メールアドレスの形がおかしいです：${bad}`);
      if (enabled && !list.length) throw new Error("送り先のメールアドレスを入力してください。");
      await api.saveNotifySettings({ enabled, emails: list.join("\n") });
      setMessage(enabled ? "保存しました。毎朝7時ごろに期限を確認してメールします。" : "保存しました（通知はオフです）。");
    });

  const saveSender = () =>
    run(async () => {
      const u = gmailUser.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u)) throw new Error("送信元の Gmail アドレスを正しく入力してください。");
      const pw = pwInput.replace(/\s/g, "");
      if (pw && pw.length !== 16) throw new Error("アプリ パスワードは16文字です（空白は入れても入れなくてもOK）。");
      if (!pw && !pwHint) throw new Error("アプリ パスワードを入力してください。");
      await api.saveNotifySender({ gmailUser: u, appPassword: pw });
      if (pw) setPwHint(pw.slice(-3));
      setPwInput("");
      setMessage("送信元を保存しました。「テストメールを送る」で届くか確かめられます。");
    });

  const test = () =>
    run(async () => {
      const out = await api.sendTestNotify();
      setMessage(`${out.to}あてにテストメールを送りました（期限が近い・切れている機械 ${out.count}台）。`);
    });

  return (
    <div className="master-card">
      <h3>期限のメール通知</h3>
      <p className="master-desc">
        特定自主検査と車検の期限を毎朝確認し、期限の30日前・7日前・当日になった機械があればメールで知らせます。期限切れの機械は毎週月曜にまとめて知らせます。
      </p>
      {!loaded ? (
        <p className="picker-hint">読み込み中…</p>
      ) : (
        <>
          <label className="notify-toggle">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={busy} />
            メールで知らせる
          </label>
          <Field label="送り先（複数は改行かカンマで区切る）">
            <textarea
              className="input"
              rows={3}
              placeholder={"senmu@example.com\nkoumu@example.com"}
              value={emails}
              onChange={(e) => setEmails(e.target.value)}
              disabled={busy}
            />
          </Field>
          <div className="backup-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy}>保存</button>
          </div>

          <h4 className="notify-sub">送信元の Gmail</h4>
          <p className="api-key-status">
            {gmailUser && pwHint ? `登録済み：${gmailUser}（パスワード ••••${pwHint}）` : "未登録"}
          </p>
          <Field label="送信元の Gmail アドレス">
            <input
              className="input"
              type="email"
              autoComplete="off"
              placeholder="example@gmail.com"
              value={gmailUser}
              onChange={(e) => setGmailUser(e.target.value)}
              disabled={busy}
            />
          </Field>
          <Field label={pwHint ? "アプリ パスワードを変更（変えないなら空欄）" : "アプリ パスワード（16文字）"}>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              placeholder="xxxx xxxx xxxx xxxx"
              value={pwInput}
              onChange={(e) => setPwInput(e.target.value)}
              disabled={busy}
            />
          </Field>
          <div className="backup-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={saveSender} disabled={busy || !gmailUser.trim()}>
              送信元を保存
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={test} disabled={busy || !list.length || !pwHint}>
              テストメールを送る
            </button>
          </div>
          <p className="picker-hint">
            アプリ パスワードは、Gmail のふだんのパスワードとは別のものです。Google アカウントで2段階認証をオンにしてから{" "}
            <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">
              アプリ パスワード
            </a>{" "}
            の画面で作れます。画面には末尾3文字だけを表示し、見られるのは管理者だけです。テストメールは、保存した送り先に今の期限の状況を送ります。
          </p>
        </>
      )}
      {message && <p className="success-text">{message}</p>}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function ApiKeySettings() {
  const [status, setStatus] = useState(null); // null（未登録） | { key_hint, updated_at }
  const [loaded, setLoaded] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .fetchGeminiKeyStatus()
      .then(setStatus)
      .catch((err) => setError(err.message || "登録状況を読み込めませんでした。"))
      .finally(() => setLoaded(true));
  }, []);

  const run = async (fn) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (err) {
      setError(err.message || "処理に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      const v = keyInput.trim();
      if (!v) throw new Error("API キーを入力してください。");
      await api.saveGeminiKey(v);
      setKeyInput("");
      setStatus(await api.fetchGeminiKeyStatus());
      setMessage("保存しました。「接続テスト」で使えるか確認できます。");
    });

  const test = () =>
    run(async () => {
      await api.testGeminiKey();
      setMessage("接続できました。記録表の「AI判定」が使えます。");
    });

  const remove = () => {
    if (!window.confirm("登録した API キーを削除しますか？削除すると AI判定は使えなくなります。")) return;
    run(async () => {
      await api.deleteGeminiKey();
      setStatus(null);
      setMessage("削除しました。");
    });
  };

  return (
    <div className="master-card">
      <h3>AI判定（Gemini）</h3>
      <p className="master-desc">
        特定自主検査記録表の「型式から装備と注意点を判定」で使う、Google Gemini の API キーを登録します。キーは台帳ごとに保存され、招待したメンバーも同じキーで AI を使えます。画面には末尾4文字だけを表示します。
      </p>
      <p className="api-key-status">
        {!loaded
          ? "読み込み中…"
          : status
            ? `登録済み：••••${status.key_hint}（${fmtDate(String(status.updated_at).slice(0, 10))} 更新）`
            : "未登録"}
      </p>
      <Field label={status ? "新しい API キーに変更" : "API キー"}>
        <div className="inline-add">
          <input
            className="input"
            type="password"
            autoComplete="off"
            placeholder="AIza… で始まるキーを貼り付け"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save();
              }
            }}
            disabled={busy}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || !keyInput.trim()}>
            保存
          </button>
        </div>
      </Field>
      {status && (
        <div className="backup-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={test} disabled={busy}>
            接続テスト
          </button>
          <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={remove} disabled={busy}>
            キーを削除
          </button>
        </div>
      )}
      <p className="picker-hint">
        キーは{" "}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
          Google AI Studio
        </a>{" "}
        で作れます（Google アカウントが必要）。無料枠では、送った内容が Google のサービス改善に使われる場合があります。
      </p>
      {message && <p className="success-text">{message}</p>}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function BrandingSettings({ profile, onUpdate }) {
  const [titleValue, setTitleValue] = useState((profile && profile.app_title) || "");
  const [titleSaving, setTitleSaving] = useState(false);
  const [logoPreview, setLogoPreview] = useState((profile && profile.logo_url) || "");
  const [headerPreview, setHeaderPreview] = useState((profile && profile.header_image_url) || "");
  const [bgPreview, setBgPreview] = useState((profile && profile.background_image_url) || "");
  const [error, setError] = useState("");

  const saveTitle = async () => {
    setError("");
    setTitleSaving(true);
    try {
      await onUpdate({ app_title: titleValue.trim() || null });
    } catch (err) {
      setError(err.message || "更新に失敗しました。");
    } finally {
      setTitleSaving(false);
    }
  };

  const handleUpload = async (file, field, setPreview) => {
    setError("");
    try {
      const url = await api.uploadPhoto(file, "branding");
      setPreview(url);
      await onUpdate({ [field]: url });
    } catch (err) {
      setError(err.message || "アップロードに失敗しました。");
    }
  };

  const handleRemove = async (field, setPreview) => {
    setPreview("");
    try {
      await onUpdate({ [field]: null });
    } catch (err) {
      setError(err.message || "更新に失敗しました。");
    }
  };

  return (
    <div className="master-card">
      <h3>表示設定</h3>
      <p className="master-desc">
        台帳の名称・会社ロゴ・ヘッダー画像・背景画像を変更すると、台帳全体の見た目をカスタマイズできます。
      </p>
      <Field label="台帳の名称">
        <div className="inline-add">
          <input
            className="input"
            placeholder="重機保全台帳"
            value={titleValue}
            onChange={(e) => setTitleValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                saveTitle();
              }
            }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={saveTitle} disabled={titleSaving}>
            {titleSaving ? "保存中…" : "保存"}
          </button>
        </div>
      </Field>
      <PhotoUploadField
        label="会社ロゴ（ヘッダーの印マークの代わりに表示）"
        previewUrl={logoPreview}
        onFileSelected={(f) => handleUpload(f, "logo_url", setLogoPreview)}
        onRemove={() => handleRemove("logo_url", setLogoPreview)}
      />
      <PhotoUploadField
        label="ヘッダー背景画像"
        previewUrl={headerPreview}
        onFileSelected={(f) => handleUpload(f, "header_image_url", setHeaderPreview)}
        onRemove={() => handleRemove("header_image_url", setHeaderPreview)}
      />
      <PhotoUploadField
        label="アプリ全体の背景画像"
        previewUrl={bgPreview}
        onFileSelected={(f) => handleUpload(f, "background_image_url", setBgPreview)}
        onRemove={() => handleRemove("background_image_url", setBgPreview)}
      />
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

/* ------------------------------ Backup card --------------------------- */
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function backupStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return `"${s.replace(/"/g, '""')}"`;
}

function BackupCard({ profile }) {
  const [includePhotos, setIncludePhotos] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadAll = async () => {
    const [machines, options, contents] = await Promise.all([
      api.fetchMachines(),
      api.fetchMasterOptions(),
      api.fetchMasterContent(),
    ]);
    return { machines, options, contents };
  };

  const handleJson = async () => {
    setBusy(true);
    setError("");
    setMessage("データを読み込み中…");
    try {
      const { machines, options, contents } = await loadAll();
      const sorted = byKanriNo(machines);
      const backup = {
        app: "juki-hozen-daicho",
        version: 1,
        exported_at: new Date().toISOString(),
        includes_photo_data: includePhotos,
        profile: profile
          ? {
              display_name: profile.display_name,
              app_title: profile.app_title,
              logo_url: profile.logo_url,
              header_image_url: profile.header_image_url,
              background_image_url: profile.background_image_url,
            }
          : null,
        machines: sorted,
        master_options: options,
        master_content: contents,
      };

      if (includePhotos) {
        const urls = new Set();
        sorted.forEach((m) => {
          if (m.photo_url) urls.add(m.photo_url);
          (m.maintenance_records || []).forEach((r) => r.photo_url && urls.add(r.photo_url));
        });
        if (profile) {
          [profile.logo_url, profile.header_image_url, profile.background_image_url].forEach((u) => u && urls.add(u));
        }
        const list = Array.from(urls);
        const photos = {};
        const failed = [];
        for (let i = 0; i < list.length; i++) {
          setMessage(`写真を取得中… ${i + 1} / ${list.length}`);
          try {
            const res = await fetch(list[i]);
            if (!res.ok) throw new Error(String(res.status));
            photos[list[i]] = await blobToDataUrl(await res.blob());
          } catch (e) {
            failed.push(list[i]);
          }
        }
        backup.photos = photos;
        backup.photos_failed = failed;
      }

      downloadFile(`juki-hozen-backup-${backupStamp()}.json`, JSON.stringify(backup, null, 2), "application/json");
      const recordCount = sorted.reduce((n, m) => n + (m.maintenance_records || []).length, 0);
      setMessage(
        `保存しました：機械${sorted.length}台・整備記録${recordCount}件` +
          (includePhotos ? `・写真${Object.keys(backup.photos).length}枚` : "") +
          "（「ダウンロード」フォルダを確認してください）"
      );
    } catch (err) {
      setMessage("");
      setError(err.message || "バックアップに失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  const handleCsv = async () => {
    setBusy(true);
    setError("");
    setMessage("データを読み込み中…");
    try {
      const { machines } = await loadAll();
      const header = [
        "管理番号", "機種", "メーカー", "型式", "車台番号", "購入年月日", "初年度登録", "点検周期(日)", "稼働時間(h)",
        "次回特定自主検査予定日", "次回車検日", "整備日", "実施者", "整備時の稼働時間(h)", "整備内容", "メモ",
        "次回点検予定日", "記録の次回特定自主検査予定日", "整備写真URL", "機械写真URL",
      ];
      const rows = [header];
      byKanriNo(machines).forEach((m) => {
        const base = [
          m.kanri_no, m.kishu, m.maker, m.katashiki, m.chassis_no, m.purchase_date, m.first_registration ? m.first_registration.slice(0, 7) : "", m.cycle_days, m.hours,
          m.next_legal_date, m.shaken_date,
        ];
        const records = [...(m.maintenance_records || [])].sort((a, b) => (a.date < b.date ? 1 : -1));
        if (records.length === 0) {
          rows.push([...base, "", "", "", "", "", "", "", "", m.photo_url]);
        } else {
          records.forEach((r) => {
            rows.push([
              ...base,
              r.date,
              r.worker,
              r.hours,
              (r.content || []).map(formatContentItem).join("／"),
              r.memo,
              r.next_date,
              r.legal_date,
              r.photo_url,
              m.photo_url,
            ]);
          });
        }
      });
      const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
      downloadFile(`juki-hozen-list-${backupStamp()}.csv`, csv, "text/csv;charset=utf-8");
      setMessage(`保存しました：${rows.length - 1}行（「ダウンロード」フォルダを確認してください）`);
    } catch (err) {
      setMessage("");
      setError(err.message || "CSVの保存に失敗しました。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="master-card">
      <h3>バックアップ</h3>
      <p className="master-desc">
        登録した機械・整備記録・マスタ設定を、このパソコンにファイルとして保存します。月に1回など、定期的に保存しておくと安心です。
      </p>
      <label className="backup-check">
        <input type="checkbox" checked={includePhotos} onChange={(e) => setIncludePhotos(e.target.checked)} disabled={busy} />
        <span>写真もファイルに含める（ファイルが大きくなり、時間がかかります）</span>
      </label>
      <div className="backup-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={handleJson} disabled={busy}>
          バックアップをダウンロード
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleCsv} disabled={busy}>
          Excel用の一覧（CSV）
        </button>
      </div>
      <p className="picker-hint">
        「バックアップ」は全データの保存用（.json）、「Excel用の一覧」は表で見るための .csv です。
      </p>
      {message && <p className="success-text">{message}</p>}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

/* ------------------------------ Master page --------------------------- */
function MasterPage({
  onBack,
  kishu,
  maker,
  worker,
  content,
  quickMaker,
  onAddOpt,
  onRemoveOpt,
  onAddContent,
  onRemoveContent,
  onChangeContentUnit,
  onRenameContent,
  machines,
  onDeleteMachine,
  profile,
  onUpdateProfile,
  isOwner = true,
}) {
  return (
    <div className="detail">
      <button className="back-link" onClick={onBack}>← 一覧に戻る</button>
      <div>
        <h2 className="master-title">マスタ編集</h2>
        <p className="master-page-desc">機種・メーカー・実施者・整備内容の選択肢を管理します。削除しても、すでに登録済みの記録には影響しません。</p>
      </div>
      <div className="master-grid">
        <MasterListEditor title="機種" items={kishu} onAdd={(v) => onAddOpt("kishu", v)} onRemove={onRemoveOpt} />
        <MasterListEditor title="メーカー" items={maker} onAdd={(v) => onAddOpt("maker", v)} onRemove={onRemoveOpt} />
        <MasterListEditor title="実施者" items={worker} onAdd={(v) => onAddOpt("worker", v)} onRemove={onRemoveOpt} />
        <MasterContentEditor items={content} onAdd={onAddContent} onRemove={onRemoveContent} onChangeUnit={onChangeContentUnit} onRename={onRenameContent} />
        <MasterListEditor
          title="検索ボタン（メーカー別）"
          items={quickMaker}
          onAdd={(v) => onAddOpt("quick_maker", v)}
          onRemove={onRemoveOpt}
        />
        <MachineDeleteManager machines={machines} onDelete={onDeleteMachine} />
        <TeamSettings />
        <NotifySettings />
        {isOwner && <BrandingSettings profile={profile} onUpdate={onUpdateProfile} />}
        <ApiKeySettings />
        <BackupCard profile={profile} />
      </div>
    </div>
  );
}

/* -------------------------------- Ledger app --------------------------------- */
const ROLE_LABELS = { admin: "管理者", editor: "記入者", viewer: "閲覧のみ" };

export default function Ledger({ profile, userId, workspace, onProfileChange, onSignOut }) {
  const role = workspace?.role || "admin";
  const isAdmin = role === "admin";
  const canWrite = role !== "viewer";
  const isOwner = !workspace || workspace.ownerId === userId;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [machines, setMachines] = useState([]);
  const [masterOptions, setMasterOptions] = useState([]); // [{id, type, value}]
  const [masterContent, setMasterContent] = useState([]); // [{id, name, unit}]

  const [selectedId, setSelectedId] = useState(null);
  const [showAddMachine, setShowAddMachine] = useState(false);
  const [showEditMachine, setShowEditMachine] = useState(false);
  const [showAddRecord, setShowAddRecord] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [page, setPage] = useState("list");
  const [statusFilter, setStatusFilter] = useState(null); // null | "good" | "soon" | "due" | "none"
  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState(null);

  // ステータスチップを押したら、メーカー絞り込み・検索・詳細表示を解除してステータス別一覧を出す
  const toggleStatusFilter = (key) => {
    setStatusFilter((v) => (v === key ? null : key));
    setQuickFilter(null);
    setSearchQuery("");
    setSelectedId(null);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const MAX_ATTEMPTS = 4;
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const [ms, opts, contents] = await Promise.all([
            api.fetchMachines(),
            api.fetchMasterOptions(),
            api.fetchMasterContent(),
          ]);
          setMachines(ms);
          setMasterOptions(opts);
          setMasterContent(contents);
          return;
        } catch (err) {
          // 時計のずれによる一時的なトークンエラーは、少し待ってトークンを更新し自動でやり直す
          if (!api.isJwtTimeError(err) || attempt >= MAX_ATTEMPTS) throw err;
          await new Promise((r) => setTimeout(r, attempt * 2000));
          try {
            await api.refreshSession();
          } catch {}
        }
      }
    } catch (err) {
      setLoadError(
        api.isJwtTimeError(err)
          ? "ログイン情報の確認に失敗しました。端末の日付と時刻が「自動設定」になっているか確認してから、再読み込みしてください。"
          : err.message || "データの読み込みに失敗しました。"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const kishuOptions = useMemo(() => masterOptions.filter((o) => o.type === "kishu"), [masterOptions]);
  const makerOptions = useMemo(() => masterOptions.filter((o) => o.type === "maker"), [masterOptions]);
  const workerOptions = useMemo(() => masterOptions.filter((o) => o.type === "worker"), [masterOptions]);
  const quickMakerOptions = useMemo(() => masterOptions.filter((o) => o.type === "quick_maker"), [masterOptions]);

  const addOption = async (type, value) => {
    const row = await api.addMasterOption(type, value);
    setMasterOptions((prev) => [...prev, row]);
  };
  const removeOption = async (id) => {
    await api.removeMasterOption(id);
    setMasterOptions((prev) => prev.filter((o) => o.id !== id));
  };
  const addContentOption = async ({ name, unit }) => {
    const row = await api.addMasterContent(name, unit);
    setMasterContent((prev) => [...prev, row]);
  };
  const removeContentOption = async (id) => {
    await api.removeMasterContent(id);
    setMasterContent((prev) => prev.filter((o) => o.id !== id));
  };
  const renameContent = async (id, name) => {
    await api.updateMasterContentName(id, name);
    setMasterContent((prev) =>
      prev.map((o) => (o.id === id ? { ...o, name } : o)).sort((a, b) => a.name.localeCompare(b.name, "ja"))
    );
  };

  const changeContentUnit = async (id, unit) => {
    await api.updateMasterContentUnit(id, unit);
    setMasterContent((prev) => prev.map((o) => (o.id === id ? { ...o, unit } : o)));
  };

  const STATUS_LABELS = { good: "良好", soon: "点検間近", due: "要点検", none: "未点検" };

  const machinesByStatus = useMemo(() => {
    const map = { good: [], soon: [], due: [], none: [] };
    machines.forEach((m) => {
      const s = getStatus(m);
      const key = Object.keys(TONES).find((k) => TONES[k] === s);
      map[key].push(m);
    });
    map.good = byKanriNo(map.good);
    map.soon = byKanriNo(map.soon);
    map.due = byKanriNo(map.due);
    map.none = byKanriNo(map.none);
    return map;
  }, [machines]);

  const summary = useMemo(
    () => ({
      good: machinesByStatus.good.length,
      soon: machinesByStatus.soon.length,
      due: machinesByStatus.due.length,
      none: machinesByStatus.none.length,
    }),
    [machinesByStatus]
  );

  const visibleGroups = useMemo(() => {
    // 検索中は、状態に関係なく当てはまる機械をすべて下の一覧に出す
    if (searchQuery.trim()) {
      return [{ key: "search", label: `「${searchQuery.trim()}」の検索結果`, list: byKanriNo(machines.filter((m) => matchesQuery(m, searchQuery))) }];
    }
    if (statusFilter) {
      return [{ key: statusFilter, label: STATUS_LABELS[statusFilter], list: machinesByStatus[statusFilter] }];
    }
    const groups = [];
    if (machinesByStatus.due.length) groups.push({ key: "due", label: "要点検", list: machinesByStatus.due });
    if (machinesByStatus.soon.length) groups.push({ key: "soon", label: "点検間近", list: machinesByStatus.soon });
    return groups;
  }, [statusFilter, machinesByStatus, machines, searchQuery]);

  const selected = machines.find((m) => m.id === selectedId) || null;
  const existingNos = machines.map((m) => m.kanri_no);

  const handleAddMachine = async (payload) => {
    const row = await api.addMachine(payload);
    setMachines((prev) => [{ ...row, maintenance_records: [] }, ...prev]);
    setShowAddMachine(false);
    setSelectedId(row.id);
  };

  const handleAddRecord = async (payload) => {
    const row = await api.addRecord(payload);
    setMachines((prev) =>
      prev.map((m) =>
        m.id === selected.id
          ? {
              ...m,
              hours: Math.max(m.hours, row.hours),
              next_legal_date: row.legal_date || m.next_legal_date,
              maintenance_records: [...(m.maintenance_records || []), row],
            }
          : m
      )
    );
    if (row.hours > selected.hours) await api.updateMachineHours(selected.id, row.hours);
    if (row.legal_date) await api.updateMachine(selected.id, { next_legal_date: row.legal_date });
    setShowAddRecord(false);
  };

  const handleUpdateRecord = async (payload) => {
    const updated = await api.updateRecord(editingRecord.id, payload);
    setMachines((prev) =>
      prev.map((m) =>
        m.id === selected.id
          ? {
              ...m,
              hours: Math.max(m.hours, updated.hours),
              next_legal_date: updated.legal_date || m.next_legal_date,
              maintenance_records: (m.maintenance_records || []).map((r) =>
                r.id === updated.id ? updated : r
              ),
            }
          : m
      )
    );
    if (updated.hours > selected.hours) await api.updateMachineHours(selected.id, updated.hours);
    if (updated.legal_date) await api.updateMachine(selected.id, { next_legal_date: updated.legal_date });
    setEditingRecord(null);
  };

  const handleDeleteRecord = async (record) => {
    try {
      await api.deleteRecord(record.id);
    } catch (err) {
      window.alert(err.message || "削除に失敗しました。");
      return;
    }
    setMachines((prev) =>
      prev.map((m) =>
        m.id === selected.id
          ? { ...m, maintenance_records: (m.maintenance_records || []).filter((r) => r.id !== record.id) }
          : m
      )
    );
  };

  // 特定自主検査の記録を保存したら、台帳の次回特定自主検査日（と稼働時間）もそろえる
  const handleInspected = useCallback(async (ledgerId, nextDue, hours) => {
    const m = machines.find((x) => x.id === ledgerId);
    if (!m) return;
    const patch = {};
    if (nextDue && (!m.next_legal_date || nextDue > m.next_legal_date)) patch.next_legal_date = nextDue;
    const h = Number(hours);
    if (Number.isFinite(h) && h > (Number(m.hours) || 0)) patch.hours = h;
    if (!Object.keys(patch).length) return;
    await api.updateMachine(ledgerId, patch);
    setMachines((prev) => prev.map((x) => (x.id === ledgerId ? { ...x, ...patch } : x)));
  }, [machines]);

  // 点検間近・要点検の機械で、点検しなくてよいときに次回予定を「今日から点検周期の日数後」に付け直す
  const handleResetCycle = async (next) => {
    const id = selected.id;
    try {
      await api.updateMachine(id, { next_legal_date: next });
    } catch (err) {
      window.alert(err.message || "リセットできませんでした。");
      return;
    }
    setMachines((prev) => prev.map((m) => (m.id === id ? { ...m, next_legal_date: next } : m)));
  };

  const handleDeleteMachine = async (id) => {
    await api.deleteMachine(id);
    setMachines((prev) => prev.filter((m) => m.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const handleUpdateMachine = async (payload) => {
    const updated = await api.updateMachine(selected.id, payload);
    setMachines((prev) =>
      prev.map((m) => (m.id === updated.id ? { ...updated, maintenance_records: m.maintenance_records || [] } : m))
    );
    setShowEditMachine(false);
  };

  const handleUpdateProfile = async (updates) => {
    const updated = await api.updateProfile(profile.id, updates);
    if (onProfileChange) onProfileChange(updated);
  };

  if (loading) {
    return (
      <div className="ledger-loading">
        <div className="seal-mark">検</div>
        <p>読み込み中…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="ledger-loading">
        <p className="error-text">{loadError}</p>
        <button className="btn btn-primary btn-sm" onClick={loadAll}>再読み込み</button>
      </div>
    );
  }

  const headerStyle =
    profile && profile.header_image_url
      ? {
          backgroundImage: `linear-gradient(rgba(22,38,63,0.55), rgba(22,38,63,0.55)), url(${profile.header_image_url})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }
      : undefined;

  return (
    <>
      <header className="header" style={headerStyle}>
        <div className="header-row">
          {profile && profile.logo_url ? (
            <img src={profile.logo_url} alt="ロゴ" className="seal-mark seal-logo" />
          ) : (
            <div className="seal-mark">検</div>
          )}
          <div className="header-titles">
            <h1>{(profile && profile.app_title) || "重機保全台帳"}</h1>
          </div>
          <div className="header-actions">
            <span className="user-tag">
              {profile ? profile.display_name : ""} さん{!isAdmin && `（${ROLE_LABELS[role]}）`}
            </span>
            <button
              className="master-nav-btn"
              onClick={() => { setSelectedId(null); setPage(page === "tokken" ? "list" : "tokken"); }}
            >
              {page === "tokken" ? "← 一覧へ" : "📋 特定自主検査"}
            </button>
            {isAdmin && (
              <button
                className="master-nav-btn"
                onClick={() => { setSelectedId(null); setPage(page === "master" ? "list" : "master"); }}
              >
                {page === "master" ? "← 一覧へ" : "⚙ マスタ編集"}
              </button>
            )}
            <button className="master-nav-btn logout-btn" onClick={onSignOut}>ログアウト</button>
          </div>
        </div>
      </header>

      {page === "tokken" ? (
        <div className="content content-top tokken-wrap">
          <TokkenApp store={tokkenStore} ledgerMachines={machines} role={role} onInspected={handleInspected} />
        </div>
      ) : page === "master" && isAdmin ? (
        <div className="content content-top">
          <MasterPage
            onBack={() => setPage("list")}
            kishu={kishuOptions}
            maker={makerOptions}
            worker={workerOptions}
            content={masterContent}
            quickMaker={quickMakerOptions}
            onAddOpt={addOption}
            onRemoveOpt={removeOption}
            onAddContent={addContentOption}
            onRemoveContent={removeContentOption}
            onChangeContentUnit={changeContentUnit}
            onRenameContent={renameContent}
            machines={machines}
            onDeleteMachine={handleDeleteMachine}
            profile={profile}
            onUpdateProfile={handleUpdateProfile}
            isOwner={isOwner}
          />
        </div>
      ) : (
        <>
          <div className="summary-strip">
            <button
              type="button"
              className={"summary-chip" + (statusFilter === "good" ? " active" : "")}
              onClick={() => toggleStatusFilter("good")}
            >
              <span className="summary-dot" style={{ background: TONES.good.ink }} />良好 {summary.good}
            </button>
            <button
              type="button"
              className={"summary-chip" + (statusFilter === "soon" ? " active" : "")}
              onClick={() => toggleStatusFilter("soon")}
            >
              <span className="summary-dot" style={{ background: TONES.soon.ink }} />点検間近 {summary.soon}
            </button>
            <button
              type="button"
              className={"summary-chip" + (statusFilter === "due" ? " active" : "")}
              onClick={() => toggleStatusFilter("due")}
            >
              <span className="summary-dot" style={{ background: TONES.due.ink }} />要点検 {summary.due}
            </button>
            <button
              type="button"
              className={"summary-chip" + (statusFilter === "none" ? " active" : "")}
              onClick={() => toggleStatusFilter("none")}
            >
              <span className="summary-dot" style={{ background: TONES.none.ink }} />未点検 {summary.none}
            </button>
          </div>

          <div className="toolbar">
            <div className="toolbar-card machine-search-card">
              <MachineSearch
                machines={machines}
                quickMakerOptions={quickMakerOptions}
                onSelect={setSelectedId}
                onAddMachine={isAdmin ? () => setShowAddMachine(true) : undefined}
                query={searchQuery}
                setQuery={setSearchQuery}
                quickFilter={quickFilter}
                setQuickFilter={setQuickFilter}
              />
            </div>
          </div>

          <div className="content">
            {selected ? (
              <MachineDetail
                machine={selected}
                onBack={() => setSelectedId(null)}
                onAddRecord={canWrite ? () => setShowAddRecord(true) : undefined}
                onEditRecord={canWrite ? (r) => setEditingRecord(r) : undefined}
                onDeleteRecord={isAdmin ? handleDeleteRecord : undefined}
                onEditMachine={isAdmin ? () => setShowEditMachine(true) : undefined}
                onResetCycle={canWrite ? handleResetCycle : undefined}
              />
            ) : machines.length === 0 ? (
              <div className="empty-state">
                <div className="seal-mark" style={{ margin: "0 auto", color: "var(--indigo-800)", borderColor: "var(--washi-line)" }}>印</div>
                <h3>台帳はまだ空です</h3>
                <p>「＋ 新規機械登録」から管理番号を入力して、最初の一台を登録しましょう。</p>
              </div>
            ) : visibleGroups.every((g) => g.list.length === 0) ? (
              <div className="empty-state">
                <div className="seal-mark" style={{ margin: "0 auto", color: "var(--indigo-800)", borderColor: "var(--washi-line)" }}>
                  {searchQuery.trim() ? "無" : statusFilter ? TONES[statusFilter].kanji : "良"}
                </div>
                <h3>{searchQuery.trim() ? `「${searchQuery.trim()}」に該当する機械はありません` : statusFilter ? `「${STATUS_LABELS[statusFilter]}」に該当する機械はありません` : "現在、点検が必要な機械はありません"}</h3>
                <p>
                  {searchQuery.trim()
                    ? "管理番号・機種・メーカー・型式・車体番号・場所で探せます。検索欄を空にすると元の一覧に戻ります。"
                    : statusFilter
                    ? "上のチップをもう一度押すと、要点検・点検間近の一覧に戻ります。"
                    : "要点検・点検間近の機械があれば、ここに表示されます。"}
                </p>
              </div>
            ) : (
              <div className="grouped-list">
                {visibleGroups.map((g) => (
                  <div className="maker-group" key={g.key}>
                    <div className="group-header">
                      <span className="group-header-title">{g.label}</span>
                      <span className="group-header-count">{g.list.length}台</span>
                    </div>
                    <div className="alert-list">
                      {g.list.map((m) => <AlertRow key={m.id} machine={m} onOpenDetail={setSelectedId} />)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {showAddMachine && (
        <AddMachineModal
          existingNos={existingNos}
          onClose={() => setShowAddMachine(false)}
          onSave={handleAddMachine}
          kishuOptions={kishuOptions.map((o) => o.value)}
          makerOptions={makerOptions.map((o) => o.value)}
          onAddKishu={(v) => addOption("kishu", v)}
          onAddMaker={(v) => addOption("maker", v)}
        />
      )}
      {showAddRecord && selected && (
        <AddRecordModal
          machine={selected}
          onClose={() => setShowAddRecord(false)}
          onSave={handleAddRecord}
          contentOptions={masterContent}
          onAddContentOption={addContentOption}
          workerOptions={workerOptions.map((o) => o.value)}
          onAddWorker={(v) => addOption("worker", v)}
        />
      )}
      {showEditMachine && selected && (
        <EditMachineModal
          machine={selected}
          existingNos={machines.filter((m) => m.id !== selected.id).map((m) => m.kanri_no)}
          onClose={() => setShowEditMachine(false)}
          onSave={handleUpdateMachine}
          kishuOptions={kishuOptions.map((o) => o.value)}
          makerOptions={makerOptions.map((o) => o.value)}
          onAddKishu={(v) => addOption("kishu", v)}
          onAddMaker={(v) => addOption("maker", v)}
        />
      )}
      {editingRecord && selected && (
        <EditRecordModal
          machine={selected}
          record={editingRecord}
          onClose={() => setEditingRecord(null)}
          onSave={handleUpdateRecord}
          contentOptions={masterContent}
          onAddContentOption={addContentOption}
          workerOptions={workerOptions.map((o) => o.value)}
          onAddWorker={(v) => addOption("worker", v)}
        />
      )}
    </>
  );
}
