import { supabase } from "./supabaseClient";

/* ---------------------------- Auth ---------------------------- */

// 端末とサーバーの時計のずれなどで起きる一時的なトークンのエラーか
export function isJwtTimeError(err) {
  const msg = String((err && err.message) || "");
  return /JWT issued at future|JWT expired/i.test(msg);
}

export async function refreshSession() {
  await supabase.auth.refreshSession();
}

export async function signUp({ email, password, displayName }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName || email.split("@")[0] } },
  });
  if (error) throw error;
  // 新規ユーザーには初期マスタデータ（機種・メーカー・実施者・整備内容）を投入しておく
  if (data.user) {
    await supabase.rpc("seed_master_defaults", { uid: data.user.id });
  }
  return data;
}

export async function signIn({ email, password }) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function resetPasswordForEmail(email, redirectTo) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) throw error;
}

export async function updatePassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export function onAuthStateChange(callback) {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => callback(session));
  return data.subscription;
}

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function fetchProfile(userId) {
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) throw error;
  return data;
}

export async function updateProfile(userId, updates) {
  const { data, error } = await supabase.from("profiles").update(updates).eq("id", userId).select().single();
  if (error) throw error;
  return data;
}

/* ------------------------ API keys (AI判定) ------------------------ */

// 画面には登録の有無と末尾4文字だけを返す（キー本体は読まない）
export async function fetchGeminiKeyStatus() {
  const { data, error } = await supabase.from("user_api_keys").select("key_hint, updated_at").maybeSingle();
  if (error) throw error;
  return data && data.key_hint ? data : null;
}

export async function saveGeminiKey(apiKey) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("ログインが必要です。");
  const key = apiKey.trim();
  const { error } = await supabase.from("user_api_keys").upsert(
    { owner_id: user.id, gemini_api_key: key, key_hint: key.slice(-4), updated_at: new Date().toISOString() },
    { onConflict: "owner_id" }
  );
  if (error) throw error;
}

export async function deleteGeminiKey() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("ログインが必要です。");
  const { error } = await supabase.from("user_api_keys").delete().eq("owner_id", user.id);
  if (error) throw error;
}

// 登録済みのキーで Gemini につながるかをサーバー（/api/equip）経由で確かめる
export async function testGeminiKey() {
  const session = await getSession();
  let res;
  try {
    res = await fetch("/api/equip", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
      body: JSON.stringify({ test: true }),
    });
  } catch {
    throw new Error("接続テストができませんでした。公開版（Vercel）で試してください（手元の npm run dev では動きません）。");
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `接続テストに失敗しました（${res.status}）`);
}

/* ---------------------------- Photos ---------------------------- */

// folder は "machines" または "records" を想定
export async function uploadPhoto(file, folder) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("ログインが必要です。");
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${user.id}/${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("machine-photos").upload(path, file, {
    upsert: false,
    contentType: file.type || undefined,
  });
  if (error) throw error;
  const { data } = supabase.storage.from("machine-photos").getPublicUrl(path);
  return data.publicUrl;
}

/* -------------------------- Machines --------------------------- */

export async function fetchMachines() {
  const { data, error } = await supabase
    .from("machines")
    .select("*, maintenance_records(*)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function addMachine(machine) {
  const { data, error } = await supabase.from("machines").insert(machine).select().single();
  if (error) throw error;
  return data;
}

export async function updateMachine(id, payload) {
  const { data, error } = await supabase.from("machines").update(payload).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

export async function updateMachineHours(machineId, hours) {
  const { error } = await supabase.from("machines").update({ hours }).eq("id", machineId);
  if (error) throw error;
}

export async function deleteMachine(id) {
  const { error } = await supabase.from("machines").delete().eq("id", id);
  if (error) throw error;
}

/* ----------------------- Maintenance records --------------------- */

export async function addRecord(record) {
  const { data, error } = await supabase.from("maintenance_records").insert(record).select().single();
  if (error) throw error;
  return data;
}

export async function deleteRecord(id) {
  const { error } = await supabase.from("maintenance_records").delete().eq("id", id);
  if (error) throw error;
}

export async function updateRecord(id, payload) {
  const { data, error } = await supabase
    .from("maintenance_records")
    .update(payload)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/* --------------------------- Master data --------------------------- */

export async function fetchMasterOptions() {
  const { data, error } = await supabase.from("master_options").select("*").order("value");
  if (error) throw error;
  return data;
}

export async function addMasterOption(type, value) {
  const { data, error } = await supabase
    .from("master_options")
    .insert({ type, value })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function removeMasterOption(id) {
  const { error } = await supabase.from("master_options").delete().eq("id", id);
  if (error) throw error;
}

export async function fetchMasterContent() {
  const { data, error } = await supabase.from("master_content").select("*").order("name");
  if (error) throw error;
  return data;
}

export async function addMasterContent(name, unit) {
  const { data, error } = await supabase
    .from("master_content")
    .insert({ name, unit })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function removeMasterContent(id) {
  const { error } = await supabase.from("master_content").delete().eq("id", id);
  if (error) throw error;
}

export async function updateMasterContentName(id, name) {
  const { error } = await supabase.from("master_content").update({ name }).eq("id", id);
  if (error) throw error;
}

export async function updateMasterContentUnit(id, unit) {
  const { error } = await supabase.from("master_content").update({ unit }).eq("id", id);
  if (error) throw error;
}
