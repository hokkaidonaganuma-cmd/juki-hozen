-- ============================================================
-- 重機保全台帳 -- チーム（複数人で1つの台帳を共有）と権限・期限メール通知
-- Supabase ダッシュボード > SQL Editor に貼り付けて実行してください（何度実行してもOK）
--
-- 権限
--   admin  … 管理者：機械の登録・編集・削除、マスタ編集、メンバー管理、通知設定
--   editor … 記入者：整備記録・特定自主検査の記入と編集（機械やマスタは消せない）
--   viewer … 閲覧のみ：見るだけ
-- 台帳の持ち主（今までのアカウント）は常に管理者です。
-- ============================================================

-- ------------------------------------------------------------
-- team_members: 台帳の持ち主（owner_id）に招待されたメンバー
-- 招待した時点では member_id は空で、招待されたメールアドレスでログインすると埋まる
-- ------------------------------------------------------------
create table if not exists public.team_members (
  owner_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  member_id uuid references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (owner_id, email)
);
create index if not exists team_members_member_idx on public.team_members(member_id);

-- その台帳（owner）に対するログイン中の人の権限。関係なければ null
create or replace function public.team_role(target_owner uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when target_owner = auth.uid() then 'admin'
    else (select role from public.team_members where owner_id = target_owner and member_id = auth.uid() limit 1)
  end
$$;

create or replace function public.team_can_write(target_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.team_role(target_owner) in ('admin', 'editor'), false)
$$;

create or replace function public.team_is_admin(target_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.team_role(target_owner) = 'admin', false)
$$;

-- ログインした人あての招待を受け取る（招待メールアドレスでログインしたら自動で呼ぶ）
create or replace function public.accept_team_invites()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.team_members
     set member_id = auth.uid()
   where member_id is null
     and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
     and owner_id <> auth.uid();
end $$;

-- ログインした人が使う台帳（メンバーなら招待された台帳、そうでなければ自分の台帳）と権限
create or replace function public.my_workspace()
returns table (owner_id uuid, role text) language sql stable security definer set search_path = public as $$
  select w.owner_id, w.role from (
    select t.owner_id, t.role, 0 as o from public.team_members t where t.member_id = auth.uid()
    union all
    select auth.uid(), 'admin', 1
  ) w
  order by w.o
  limit 1
$$;

alter table public.team_members enable row level security;
drop policy if exists "team_members: 参照" on public.team_members;
create policy "team_members: 参照" on public.team_members
  for select using (member_id = auth.uid() or public.team_is_admin(owner_id));
drop policy if exists "team_members: 管理者のみ追加" on public.team_members;
create policy "team_members: 管理者のみ追加" on public.team_members
  for insert with check (public.team_is_admin(owner_id));
drop policy if exists "team_members: 管理者のみ変更" on public.team_members;
create policy "team_members: 管理者のみ変更" on public.team_members
  for update using (public.team_is_admin(owner_id)) with check (public.team_is_admin(owner_id));
drop policy if exists "team_members: 管理者のみ削除" on public.team_members;
create policy "team_members: 管理者のみ削除" on public.team_members
  for delete using (public.team_is_admin(owner_id));

-- ------------------------------------------------------------
-- 各テーブルの権限（持ち主＋メンバーで共有）
-- ------------------------------------------------------------

-- profiles（台帳名・ロゴなど）：メンバーも持ち主の設定を読める。変更は本人のみ（今まで通り）
drop policy if exists "profiles: 本人のみ参照" on profiles;
drop policy if exists "profiles: 本人とメンバーが参照" on profiles;
create policy "profiles: 本人とメンバーが参照" on profiles
  for select using (auth.uid() = id or public.team_role(id) is not null);

-- machines：見る＝全員、登録・削除＝管理者、変更＝管理者と記入者（記入者は稼働時間・次回検査日だけ）
drop policy if exists "machines: 所有者のみ全操作" on machines;
drop policy if exists "machines: 参照" on machines;
drop policy if exists "machines: 登録" on machines;
drop policy if exists "machines: 変更" on machines;
drop policy if exists "machines: 削除" on machines;
create policy "machines: 参照" on machines for select using (public.team_role(owner_id) is not null);
create policy "machines: 登録" on machines for insert with check (public.team_is_admin(owner_id));
create policy "machines: 変更" on machines for update using (public.team_can_write(owner_id)) with check (public.team_can_write(owner_id));
create policy "machines: 削除" on machines for delete using (public.team_is_admin(owner_id));

create or replace function public.machines_guard()
returns trigger language plpgsql as $$
begin
  if not public.team_is_admin(old.owner_id) then
    if (to_jsonb(new) - array['hours', 'next_legal_date']) is distinct from (to_jsonb(old) - array['hours', 'next_legal_date']) then
      raise exception '機械の情報を変更できるのは管理者だけです。';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists machines_guard on machines;
create trigger machines_guard before update on machines for each row execute function public.machines_guard();

-- maintenance_records：見る＝全員、記入・変更＝管理者と記入者、削除＝管理者
drop policy if exists "records: 所有者のみ全操作" on maintenance_records;
drop policy if exists "records: 参照" on maintenance_records;
drop policy if exists "records: 記入" on maintenance_records;
drop policy if exists "records: 変更" on maintenance_records;
drop policy if exists "records: 削除" on maintenance_records;
create policy "records: 参照" on maintenance_records for select using (public.team_role(owner_id) is not null);
create policy "records: 記入" on maintenance_records for insert with check (public.team_can_write(owner_id));
create policy "records: 変更" on maintenance_records for update using (public.team_can_write(owner_id)) with check (public.team_can_write(owner_id));
create policy "records: 削除" on maintenance_records for delete using (public.team_is_admin(owner_id));

-- master_options / master_content：見る＝全員、追加＝管理者と記入者（実施者名の追加など）、変更・削除＝管理者
drop policy if exists "master_options: 所有者のみ全操作" on master_options;
drop policy if exists "master_options: 参照" on master_options;
drop policy if exists "master_options: 追加" on master_options;
drop policy if exists "master_options: 変更" on master_options;
drop policy if exists "master_options: 削除" on master_options;
create policy "master_options: 参照" on master_options for select using (public.team_role(owner_id) is not null);
create policy "master_options: 追加" on master_options for insert with check (public.team_can_write(owner_id));
create policy "master_options: 変更" on master_options for update using (public.team_is_admin(owner_id)) with check (public.team_is_admin(owner_id));
create policy "master_options: 削除" on master_options for delete using (public.team_is_admin(owner_id));

drop policy if exists "master_content: 所有者のみ全操作" on master_content;
drop policy if exists "master_content: 参照" on master_content;
drop policy if exists "master_content: 追加" on master_content;
drop policy if exists "master_content: 変更" on master_content;
drop policy if exists "master_content: 削除" on master_content;
create policy "master_content: 参照" on master_content for select using (public.team_role(owner_id) is not null);
create policy "master_content: 追加" on master_content for insert with check (public.team_can_write(owner_id));
create policy "master_content: 変更" on master_content for update using (public.team_is_admin(owner_id)) with check (public.team_is_admin(owner_id));
create policy "master_content: 削除" on master_content for delete using (public.team_is_admin(owner_id));

-- user_api_keys（Gemini のキー）：メンバーも持ち主のキーでAIを使える。登録・削除は管理者
drop policy if exists "user_api_keys: 本人のみ全操作" on public.user_api_keys;
drop policy if exists "user_api_keys: 参照" on public.user_api_keys;
drop policy if exists "user_api_keys: 管理者のみ変更" on public.user_api_keys;
create policy "user_api_keys: 参照" on public.user_api_keys for select using (public.team_role(owner_id) is not null);
create policy "user_api_keys: 管理者のみ変更" on public.user_api_keys for all using (public.team_is_admin(owner_id)) with check (public.team_is_admin(owner_id));

-- 特定自主検査：見る＝全員、記入・変更＝管理者と記入者、削除＝管理者、既定値＝管理者
drop policy if exists "own machines" on public.tokken_machines;
drop policy if exists "tokken_machines: 参照" on public.tokken_machines;
drop policy if exists "tokken_machines: 登録" on public.tokken_machines;
drop policy if exists "tokken_machines: 変更" on public.tokken_machines;
drop policy if exists "tokken_machines: 削除" on public.tokken_machines;
create policy "tokken_machines: 参照" on public.tokken_machines for select using (public.team_role(user_id) is not null);
create policy "tokken_machines: 登録" on public.tokken_machines for insert with check (public.team_can_write(user_id));
create policy "tokken_machines: 変更" on public.tokken_machines for update using (public.team_can_write(user_id)) with check (public.team_can_write(user_id));
create policy "tokken_machines: 削除" on public.tokken_machines for delete using (public.team_is_admin(user_id));

drop policy if exists "own records" on public.tokken_records;
drop policy if exists "tokken_records: 参照" on public.tokken_records;
drop policy if exists "tokken_records: 記入" on public.tokken_records;
drop policy if exists "tokken_records: 変更" on public.tokken_records;
drop policy if exists "tokken_records: 削除" on public.tokken_records;
create policy "tokken_records: 参照" on public.tokken_records for select using (public.team_role(user_id) is not null);
create policy "tokken_records: 記入" on public.tokken_records for insert with check (public.team_can_write(user_id));
create policy "tokken_records: 変更" on public.tokken_records for update using (public.team_can_write(user_id)) with check (public.team_can_write(user_id));
create policy "tokken_records: 削除" on public.tokken_records for delete using (public.team_is_admin(user_id));

drop policy if exists "own settings" on public.tokken_settings;
drop policy if exists "tokken_settings: 参照" on public.tokken_settings;
drop policy if exists "tokken_settings: 管理者のみ変更" on public.tokken_settings;
create policy "tokken_settings: 参照" on public.tokken_settings for select using (public.team_role(user_id) is not null);
create policy "tokken_settings: 管理者のみ変更" on public.tokken_settings for all using (public.team_is_admin(user_id)) with check (public.team_is_admin(user_id));

-- ------------------------------------------------------------
-- notify_settings: 期限のメール通知（毎朝、期限30日前・7日前・当日と、月曜に期限切れの一覧を送る）
-- ------------------------------------------------------------
create table if not exists public.notify_settings (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  emails text not null default '',          -- 宛先（改行・カンマ区切り）
  last_sent_on date,
  updated_at timestamptz not null default now()
);
-- 送信元の Gmail（マスタ編集で登録。パスワードは画面には末尾だけ表示し、読めるのは管理者だけ）
alter table public.notify_settings add column if not exists gmail_user text not null default '';
alter table public.notify_settings add column if not exists gmail_app_password text not null default '';
alter table public.notify_settings add column if not exists password_hint text not null default '';
alter table public.notify_settings enable row level security;
drop policy if exists "notify_settings: 参照" on public.notify_settings;
drop policy if exists "notify_settings: 管理者のみ変更" on public.notify_settings;
create policy "notify_settings: 参照" on public.notify_settings for select using (public.team_is_admin(owner_id));
create policy "notify_settings: 管理者のみ変更" on public.notify_settings for all using (public.team_is_admin(owner_id)) with check (public.team_is_admin(owner_id));
