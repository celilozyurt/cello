-- ============================================================
-- 2. güncelleme: mekan fotoğrafları
-- Supabase → SQL Editor → New query → bu dosyanın tamamını yapıştır → Run.
-- Tekrar çalıştırmak güvenlidir.
-- ============================================================

-- Mekan tablosuna fotoğraf adresi
alter table public.places add column if not exists photo text not null default '';

-- Fotoğrafların duracağı herkese açık klasör (bucket)
insert into storage.buckets (id, name, public)
values ('photos', 'photos', true)
on conflict (id) do update set public = true;

-- Sadece yöneticiler fotoğraf yükleyip silebilir; görüntülemek herkese açık (bucket public)
drop policy if exists "yonetici foto yukler" on storage.objects;
create policy "yonetici foto yukler" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_admin());
drop policy if exists "yonetici foto gunceller" on storage.objects;
create policy "yonetici foto gunceller" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and public.is_admin());
drop policy if exists "yonetici foto siler" on storage.objects;
create policy "yonetici foto siler" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_admin());
