-- ============================================================
-- 4. güncelleme: Cellist ile ortak üyeler + Listelerim
-- Supabase → SQL Editor → New query → bu dosyanın tamamını yapıştır → Run. Tekrar çalıştırmak güvenlidir.
-- Önce cellist-son.sql çalıştırılmış olmalı (Cellist'te üye açabiliyorsan çalıştırılmıştır).
--
--   * Üyeler tek listede durur (cl_members). Bir sitede açılan üye ikisine de aynı kullanıcı adı ve şifreyle girer.
--   * Yönetici tek kişidir. Üyeler mekanları değiştiremez; sadece kendi favorilerini ve puanlarını yazar.
-- ============================================================
begin;

-- ---------- Eski davet ve yönetici ekleme yolları kapanıyor ----------
-- (Tetikleyici kalsaydı davetli e-postayla açılan üye kendiliğinden yönetici olurdu.)
drop trigger if exists on_auth_user_created_admin on auth.users;
drop function if exists public.claim_admin_invite();
drop function if exists public.list_admins();
drop function if exists public.add_admin(text, text);
drop function if exists public.remove_admin(uuid, text);
drop function if exists public.create_user(text, text, text);
drop function if exists public.set_user_password(uuid, text);
drop function if exists public.is_owner();
drop table if exists public.admin_invites;

-- ---------- Tek yönetici ----------
alter table public.admins add column if not exists is_owner boolean not null default false;
do $$
declare owner_id uuid; r record;
begin
  -- Site sahibi: işaretli sahip, yoksa Cellist yöneticisi olan, yoksa ilk eklenen
  select a.user_id into owner_id from public.admins a
    left join public.cl_members m on m.user_id = a.user_id
    order by a.is_owner desc, coalesce(m.is_admin, false) desc, a.created_at, a.user_id limit 1;
  if owner_id is null then raise exception 'yonetici bulunamadi, hicbir sey degismedi'; end if;

  -- Diğer yöneticiler normal üyeye dönüyor; hesapları ve şifreleri kalıyor
  insert into public.cl_members (user_id, name)
    select a.user_id, left(coalesce(nullif(trim(a.name), ''), split_part(u.email, '@', 1)), 40)
    from public.admins a join auth.users u on u.id = a.user_id where a.user_id <> owner_id
    on conflict (user_id) do nothing;
  delete from public.admins where user_id <> owner_id;
  update public.cl_members set is_admin = false where user_id <> owner_id and is_admin;
  insert into public.cl_members (user_id, name, is_admin) values (owner_id, 'Celil', true)
    on conflict (user_id) do update set is_admin = true;

  -- Cellocation panelinden açılmış kullanıcı adları Cellist'tekilerle aynı biçime geçiyor (şifreleri aynı kalır).
  -- Aynı kullanıcı adı Cellist'te zaten varsa o hesap geçerlidir, buradaki kopya üyelikten çıkar.
  for r in select u.id, split_part(u.email, '@', 1) || '@cellist.invalid' as yeni
           from auth.users u where u.email like '%@cellocation.local' loop
    if exists (select 1 from auth.users where lower(email) = lower(r.yeni)) then
      delete from public.cl_members where user_id = r.id and not is_admin;
    else
      update auth.users set email = r.yeni, updated_at = now() where id = r.id;
      update auth.identities set identity_data = identity_data || jsonb_build_object('email', r.yeni), updated_at = now()
        where user_id = r.id and provider = 'email';
    end if;
  end loop;
end $$;
alter table public.admins drop column is_owner;

-- ---------- Listelerim: üyenin favorileri ve kendi puanı ----------
create table if not exists public.place_entries (
  user_id    uuid not null default auth.uid() references public.cl_members(user_id) on delete cascade,
  place_id   text not null references public.places(id) on update cascade on delete cascade,
  fav        boolean not null default false,
  rating     smallint check (rating between 1 and 10),
  created_at timestamptz not null default now(),
  primary key (user_id, place_id),
  check (fav or rating is not null)
);
create index if not exists place_entries_place on public.place_entries (place_id);

-- Herkes sadece kendi listesini görür ve değiştirir
alter table public.place_entries enable row level security;
drop policy if exists "kendi listesi" on public.place_entries;
create policy "kendi listesi" on public.place_entries for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and public.cl_is_member());
revoke all on public.place_entries from anon, authenticated;
grant select, insert, update, delete on public.place_entries to authenticated;

commit;

-- Site yeni tabloyu hemen görsün
notify pgrst, 'reload schema';

-- Sonuç: üyeler ve yetkileri
select m.name as ad, replace(u.email, '@cellist.invalid', '') as kullanici_adi,
       case when a.user_id is not null then 'yönetici' else 'üye' end as yetki
from public.cl_members m join auth.users u on u.id = m.user_id
left join public.admins a on a.user_id = m.user_id
order by m.is_admin desc, m.created_at;
