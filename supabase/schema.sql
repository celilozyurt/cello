-- ============================================================
-- Cellocation veritabanı (Supabase / Postgres)
-- Supabase panelinde: SQL Editor → New query → bu dosyanın tamamını yapıştır → Run.
-- Sonra aynı şekilde seed.sql dosyasını çalıştır (mevcut 212 mekanı aktarır).
-- ============================================================

-- Kategoriler (mutfaklar, sosyal tesis, gezi)
create table if not exists public.cats (
  id          text primary key,
  name        text not null,
  color       text not null default '#888888',
  grp         text not null check (grp in ('yemek', 'tesis', 'gezi')),
  sort_order  int  not null default 0
);

-- Mekanlar
create table if not exists public.places (
  id          text primary key,                 -- Google CID ya da panelin ürettiği kimlik
  name        text not null,
  cat         text not null references public.cats(id) on update cascade,
  lat         double precision,
  lng         double precision,
  url         text not null default '',
  il          text not null default '',
  ilce        text not null default '',
  address     text not null default '',
  note        text not null default '',
  rating      numeric(2,1),                     -- Google puanı (1–5)
  reviews     int,                              -- Google yorum sayısı
  gcat        text not null default '',         -- Google'daki tür
  closed      text not null default '',         -- "Kalıcı olarak kapandı" gibi
  chef        numeric(3,1) check (chef is null or (chef >= 1 and chef <= 10)),  -- Cellocation Mührü
  chef_note   text not null default '',
  photo       text not null default '',             -- panelden yüklenen fotoğrafın adresi
  updated_at  timestamptz not null default now()
);

-- Panelde değiştirildiğinde updated_at kendiliğinden güncellensin
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists places_touch on public.places;
create trigger places_touch before update on public.places
  for each row execute function public.touch_updated_at();

-- Yöneticiler: sadece bu listedeki kullanıcılar veri değiştirebilir
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- Yardımcı: giriş yapan kişi yönetici mi?
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

-- ---------- Güvenlik (Row Level Security) ----------
-- Herkes okuyabilir (site ziyaretçileri), sadece yöneticiler yazabilir.
alter table public.cats   enable row level security;
alter table public.places enable row level security;
alter table public.admins enable row level security;

drop policy if exists "herkes okur" on public.cats;
create policy "herkes okur" on public.cats for select to anon, authenticated using (true);
drop policy if exists "yonetici yazar" on public.cats;
create policy "yonetici yazar" on public.cats for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "herkes okur" on public.places;
create policy "herkes okur" on public.places for select to anon, authenticated using (true);
drop policy if exists "yonetici yazar" on public.places;
create policy "yonetici yazar" on public.places for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "kendini gorur" on public.admins;
create policy "kendini gorur" on public.admins for select to authenticated using (user_id = (select auth.uid()));

-- ---------- Erişim izinleri ----------
-- Yeni Supabase projelerinde tablolar sitenin kullandığı API'ye kendiliğinden açılmayabiliyor; açıkça izin veriyoruz.
-- (Kimin neyi değiştirebileceğini yine yukarıdaki güvenlik kuralları belirler.)
grant usage on schema public to anon, authenticated;
grant select on public.cats, public.places to anon, authenticated;
grant insert, update, delete on public.cats, public.places to authenticated;
grant select on public.admins to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Kendini yönetici yap ----------
-- Authentication → Users → Add user ile kendi e-postanı ekledikten sonra
-- aşağıdaki satırdaki e-postayı kendininkiyle değiştirip ayrıca çalıştır:
-- insert into public.admins (user_id) select id from auth.users where email = 'SENIN@EPOSTAN.com';
