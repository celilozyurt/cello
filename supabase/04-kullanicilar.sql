-- ============================================================
-- 4. güncelleme: e-postasız kullanıcılar (kullanıcı adı + şifre)
-- Supabase → SQL Editor → New query → bu dosyanın tamamını yapıştır → Run. Tekrar çalıştırmak güvenlidir.
--
--   * Site sahibi (Celil) panelden kullanıcı adı + şifre ile kişi ekler; hesap anında açılır, e-posta gitmez.
--   * Sahip herkesin şifresini değiştirebilir; herkes kendi şifresini değiştirebilir.
--   * Kullanıcı ekleme/çıkarma sadece sahipte. Diğer yöneticiler mekanları düzenler.
--   * Kullanıcı adları Supabase'de "kullaniciadi@cellocation.local" biçiminde saklanır (gerçek bir adres değil).
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

alter table public.admins add column if not exists is_owner boolean not null default false;
-- İlk yönetici (Celil) sahip olur
update public.admins set is_owner = true
where user_id = (select user_id from public.admins order by created_at, user_id limit 1)
  and not exists (select 1 from public.admins where is_owner);

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()) and is_owner);
$$;

-- Liste: kullanıcı adı, ad, sahip mi, davet mi
drop function if exists public.list_admins();
create function public.list_admins()
returns table (user_id uuid, username text, email text, name text, is_owner boolean, pending boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'yetki yok'; end if;
  return query
    select a.user_id,
           case when u.email like '%@cellocation.local' then split_part(u.email, '@', 1) else u.email::text end,
           u.email::text, a.name, a.is_owner, false, a.created_at
      from public.admins a join auth.users u on u.id = a.user_id
    union all
    select null::uuid, i.email, i.email, i.name, false, true, i.created_at from public.admin_invites i
    order by 6, 5 desc, 7;
end $$;

-- Sahip yeni kullanıcı açar (kullanıcı adı + şifre), kişi hemen yönetici olur
create or replace function public.create_user(p_username text, p_password text, p_name text default '')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := gen_random_uuid(); uname text := lower(trim(p_username)); mail text;
begin
  if not public.is_owner() then raise exception 'sadece site sahibi kullanici ekleyebilir'; end if;
  if uname !~ '^[a-z0-9._-]{3,30}$' then raise exception 'kullanici adi 3-30 karakter olmali (harf, rakam, nokta, tire)'; end if;
  if length(coalesce(p_password, '')) < 8 or octet_length(p_password) > 72 then raise exception 'sifre 8-72 karakter olmali'; end if;
  mail := uname || '@cellocation.local';
  if exists (select 1 from auth.users where lower(email) = mail) then raise exception 'bu kullanici adi alinmis'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
          extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('username', uname, 'name', trim(coalesce(p_name, ''))),
          now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text,
          jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true),
          'email', now(), now(), now());
  insert into public.admins (user_id, name) values (uid, coalesce(nullif(trim(p_name), ''), uname))
  on conflict (user_id) do nothing;
  return uid;
end $$;

-- Şifre belirle: sahip herkesinkini, herkes kendininkini
create or replace function public.set_user_password(p_user_id uuid, p_password text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_owner() or p_user_id = (select auth.uid())) then raise exception 'yetki yok'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'sifre en az 8 karakter olmali'; end if;
  if not exists (select 1 from public.admins where user_id = p_user_id) then raise exception 'kullanici bulunamadi'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
  where id = p_user_id;
end $$;

-- Ekleme/çıkarma artık sadece sahipte; sahip çıkarılamaz
create or replace function public.add_admin(p_email text, p_name text default '')
returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid; e text := lower(trim(p_email));
begin
  if not public.is_owner() then raise exception 'sadece site sahibi kullanici ekleyebilir'; end if;
  select id into uid from auth.users where lower(email) = e;
  if uid is null then raise exception 'bu e-postayla hesap yok; kullanici adi ve sifreyle ekle'; end if;
  insert into public.admins (user_id, name) values (uid, trim(coalesce(p_name, '')))
  on conflict (user_id) do update set name = coalesce(nullif(excluded.name, ''), public.admins.name);
  delete from public.admin_invites where email = e;
  return 'eklendi';
end $$;

create or replace function public.remove_admin(p_user_id uuid default null, p_email text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'sadece site sahibi kullanici cikarabilir'; end if;
  if p_user_id is not null then
    if exists (select 1 from public.admins where user_id = p_user_id and is_owner) then raise exception 'site sahibi cikarilamaz'; end if;
    delete from public.admins where user_id = p_user_id;
  end if;
  if p_email is not null then delete from public.admin_invites where email = lower(trim(p_email)); end if;
end $$;

revoke execute on function public.is_owner(), public.list_admins(), public.create_user(text, text, text),
  public.set_user_password(uuid, text), public.add_admin(text, text), public.remove_admin(uuid, text) from public, anon;
grant execute on function public.is_owner(), public.list_admins(), public.create_user(text, text, text),
  public.set_user_password(uuid, text), public.add_admin(text, text), public.remove_admin(uuid, text) to authenticated;

-- Site yeni fonksiyonları hemen görsün
notify pgrst, 'reload schema';
