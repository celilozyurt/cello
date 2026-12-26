-- ============================================================
-- 3. güncelleme: yöneticileri panelden yönetmek
-- Supabase → SQL Editor → New query → bu dosyanın tamamını yapıştır → Run. Tekrar çalıştırmak güvenlidir.
--
-- Nasıl çalışır:
--   * Panelde "Yöneticiler" sekmesinden e-posta eklersin.
--   * O e-postayla zaten bir hesap varsa (örn. Cellist'e üye) hemen yönetici olur.
--   * Hesap yoksa davet listesine girer; kişi panelde "Hesap oluştur" deyip o e-postayla
--     kaydolduğu anda kendiliğinden yönetici olur.
--   * Davetli olmayan biri hesap açsa bile hiçbir şeyi değiştiremez (güvenlik kuralları aynı).
-- ============================================================

alter table public.admins add column if not exists name text not null default '';
alter table public.admins add column if not exists created_at timestamptz not null default now();

-- Bekleyen davetler
create table if not exists public.admin_invites (
  email      text primary key check (email = lower(email)),
  name       text not null default '',
  created_at timestamptz not null default now()
);
alter table public.admin_invites enable row level security;
revoke all on public.admin_invites from anon, authenticated;

-- Yöneticiler ve davetliler listesi (sadece yöneticiler görebilir)
create or replace function public.list_admins()
returns table (user_id uuid, email text, name text, pending boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'yetki yok'; end if;
  return query
    select a.user_id, u.email::text, a.name, false, a.created_at
      from public.admins a join auth.users u on u.id = a.user_id
    union all
    select null::uuid, i.email, i.name, true, i.created_at from public.admin_invites i
    order by 4, 5;
end $$;

-- Yönetici ekle (hesap varsa hemen, yoksa davet)
create or replace function public.add_admin(p_email text, p_name text default '')
returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid; e text := lower(trim(p_email));
begin
  if not public.is_admin() then raise exception 'yetki yok'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'gecersiz e-posta'; end if;
  select id into uid from auth.users where lower(email) = e;
  if uid is not null then
    insert into public.admins (user_id, name) values (uid, trim(coalesce(p_name, '')))
    on conflict (user_id) do update set name = coalesce(nullif(excluded.name, ''), public.admins.name);
    delete from public.admin_invites where email = e;
    return 'eklendi';
  end if;
  insert into public.admin_invites (email, name) values (e, trim(coalesce(p_name, '')))
  on conflict (email) do update set name = excluded.name;
  return 'davet';
end $$;

-- Yönetici ya da daveti kaldır (kendini kaldıramazsın; panele kimse giremez hale gelmesin)
create or replace function public.remove_admin(p_user_id uuid default null, p_email text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'yetki yok'; end if;
  if p_user_id = (select auth.uid()) then raise exception 'kendini kaldiramazsin'; end if;
  if p_user_id is not null then delete from public.admins where user_id = p_user_id; end if;
  if p_email is not null then delete from public.admin_invites where email = lower(trim(p_email)); end if;
end $$;

-- Davetli biri hesap açınca kendiliğinden yönetici olsun
create or replace function public.claim_admin_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare inv public.admin_invites;
begin
  select * into inv from public.admin_invites where email = lower(new.email);
  if found then
    insert into public.admins (user_id, name) values (new.id, inv.name) on conflict do nothing;
    delete from public.admin_invites where email = inv.email;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created_admin on auth.users;
create trigger on_auth_user_created_admin after insert on auth.users
  for each row execute function public.claim_admin_invite();

revoke execute on function public.list_admins(), public.add_admin(text, text), public.remove_admin(uuid, text) from public, anon;
grant execute on function public.list_admins(), public.add_admin(text, text), public.remove_admin(uuid, text) to authenticated;
revoke execute on function public.claim_admin_invite() from public, anon, authenticated;

-- Mevcut yöneticinin adını doldur
update public.admins set name = 'Celil' where name = '';
