import { supabase } from "./supabaseClient";

/* -------------------------- Workspace -------------------------- */
// 複数人で1つの台帳を共有する。ws.ownerId＝台帳の持ち主、ws.role＝admin / editor / viewer
const ws = { ownerId: null, role: "admin" };

export function getWorkspace() {
  return { ...ws };
}

// ログイン後に呼ぶ：自分あての招待を受け取り、使う台帳と権限を決める
export async function loadWorkspace(userId) {
  ws.ownerId = userId;
  ws.role = "admin";
  try {
    await supabase.rpc("accept_team_invites");
    const { data, error } = await supabase.rpc("my_workspace");
    if (!error && data && data[0]) {
      ws.ownerId = data[0].owner_id;
      ws.role = data[0].role;
    }
  } catch {
    // チーム機能の SQL（supabase/team.sql）が未実行なら、今まで通り自分の台帳だけを使う
  }
  return getWorkspace();
}

const ownerOf = () => ws.ownerId;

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
  const { data, error } = await supabase
    .from("user_api_keys")
    .select("key_hint, updated_at")
    .eq("owner_id", ownerOf())
    .maybeSingle();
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
    { owner_id: ownerOf() || user.id, gemini_api_key: key, key_hint: key.slice(-4), updated_at: new Date().toISOString() },
    { onConflict: "owner_id" }
  );
  if (error) throw error;
}

export async function deleteGeminiKey() {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("ログインが必要です。");
  const { error } = await supabase.from("user_api_keys").delete().eq("owner_id", ownerOf() || user.id);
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
    .eq("owner_id", ownerOf())
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function addMachine(machine) {
  const { data, error } = await supabase.from("machines").insert({ ...machine, owner_id: ownerOf() }).select().single();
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
  const { data, error } = await supabase.from("maintenance_records").insert({ ...record, owner_id: ownerOf() }).select().single();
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
  const { data, error } = await supabase.from("master_options").select("*").eq("owner_id", ownerOf()).order("value");
  if (error) throw error;
  return data;
}

export async function addMasterOption(type, value) {
  const { data, error } = await supabase
    .from("master_options")
    .insert({ type, value, owner_id: ownerOf() })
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
  const { data, error } = await supabase.from("master_content").select("*").eq("owner_id", ownerOf()).order("name");
  if (error) throw error;
  return data;
}

export async function addMasterContent(name, unit) {
  const { data, error } = await supabase
    .from("master_content")
    .insert({ name, unit, owner_id: ownerOf() })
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

/* ------------------------ Team（メンバーと権限） ------------------------ */

export async function fetchTeamMembers() {
  const { data, error } = await supabase
    .from("team_members")
    .select("*")
    .eq("owner_id", ownerOf())
    .order("created_at");
  if (error) throw error;
  return data;
}

export async function inviteTeamMember(email, role) {
  const { data, error } = await supabase
    .from("team_members")
    .insert({ owner_id: ownerOf(), email: email.trim().toLowerCase(), role })
    .select()
    .single();
  if (error) {
    if (error.code === "23505") throw new Error("このメールアドレスはすでに登録されています。");
    throw error;
  }
  return data;
}

export async function updateTeamMemberRole(email, role) {
  const { error } = await supabase.from("team_members").update({ role }).eq("owner_id", ownerOf()).eq("email", email);
  if (error) throw error;
}

export async function removeTeamMember(email) {
  const { error } = await supabase.from("team_members").delete().eq("owner_id", ownerOf()).eq("email", email);
  if (error) throw error;
}

/* ------------------------ 期限のメール通知 ------------------------ */

export async function fetchNotifySettings() {
  // パスワード本体は読まない（登録の有無は password_hint で分かる）
  const { data, error } = await supabase
    .from("notify_settings")
    .select("enabled, emails, gmail_user, password_hint")
    .eq("owner_id", ownerOf())
    .maybeSingle();
  if (error) throw error;
  return data || { enabled: false, emails: "", gmail_user: "", password_hint: "" };
}

// 送信元の Gmail アドレスとアプリ パスワードを登録する（appPassword が空ならアドレスだけ変える）
export async function saveNotifySender({ gmailUser, appPassword }) {
  const row = { owner_id: ownerOf(), gmail_user: gmailUser.trim(), updated_at: new Date().toISOString() };
  const pw = (appPassword || "").replace(/\s/g, "");
  if (pw) {
    row.gmail_app_password = pw;
    row.password_hint = pw.slice(-3);
  }
  const { error } = await supabase.from("notify_settings").upsert(row, { onConflict: "owner_id" });
  if (error) throw error;
}

export async function saveNotifySettings({ enabled, emails }) {
  const { error } = await supabase
    .from("notify_settings")
    .upsert({ owner_id: ownerOf(), enabled, emails, updated_at: new Date().toISOString() }, { onConflict: "owner_id" });
  if (error) throw error;
}

// 今の内容でテストメールを送る（サーバーの /api/notify 経由）
export async function sendTestNotify() {
  const session = await getSession();
  let res;
  try {
    res = await fetch("/api/notify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
      body: JSON.stringify({ test: true, owner_id: ownerOf() }),
    });
  } catch {
    throw new Error("送信できませんでした。公開版（Vercel）で試してください（手元の npm run dev では動きません）。");
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `送信に失敗しました（${res.status}）`);
  return out;
}
