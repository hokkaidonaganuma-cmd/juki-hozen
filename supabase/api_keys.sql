-- ------------------------------------------------------------
-- user_api_keys: 利用者ごとの外部APIキー（AI判定で使う Gemini のキーなど）
-- 本人だけが登録・更新・削除でき、他の利用者からは見えません。
-- 画面には末尾4文字（key_hint）だけを表示し、キー本体はサーバー（/api/equip）だけが読み出します。
-- 既存プロジェクトでも安全に再実行できます。
-- ------------------------------------------------------------
create table if not exists public.user_api_keys (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  gemini_api_key text not null default '',
  key_hint text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.user_api_keys enable row level security;

drop policy if exists "user_api_keys: 本人のみ全操作" on public.user_api_keys;
create policy "user_api_keys: 本人のみ全操作" on public.user_api_keys
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
