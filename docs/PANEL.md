# Cellocation Panel – kurulum

Panel adresi: **https://celilozyurt.github.io/cello/admin/**

Veriler Supabase'de (ücretsiz bir Postgres veritabanı) duruyor. Site ziyaretçileri sadece okuyabiliyor;
eklemek, düzenlemek ve silmek sadece **yönetici** olarak tanımlı hesaba açık. Bu kural veritabanının kendisinde
(Row Level Security) olduğu için panel sayfasını biri açsa bile bir şey değiştiremez.

## 1. Supabase projesi aç (bir kerelik, ~5 dakika)

1. **supabase.com** → **Start your project** → GitHub hesabınla giriş yap.
2. **New project**:
   - Name: `cellocation`
   - Database password: güçlü bir şifre üret ve bir yere kaydet (panel için gerekmiyor, ama saklamakta fayda var)
   - Region: **Central EU (Frankfurt)** (Türkiye'ye en yakın)
   - Plan: **Free**
3. Proje hazır olunca (1–2 dk) sol menüden **SQL Editor** → **New query**:
   - `supabase/schema.sql` dosyasının tamamını yapıştır → **Run**. (Tabloları ve güvenlik kurallarını kurar.)
   - Yeni bir sorgu aç, `supabase/seed.sql` dosyasının tamamını yapıştır → **Run**. (Mevcut 212 mekanı ve kategorileri aktarır.)

## 2. Kendi hesabını aç ve yönetici yap

1. Sol menü **Authentication** → **Users** → **Add user** → **Create new user**:
   e-postanı ve panelde kullanacağın şifreyi yaz, **Auto Confirm User** işaretli olsun.
2. **SQL Editor**'de şu satırı kendi e-postanla çalıştır:
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'SENIN@EPOSTAN.com';
   ```
3. Başkası hesap açamasın: **Authentication** → **Sign In / Providers** (ya da **Settings**) →
   **Allow new users to sign up** kapalı olsun. (Açık kalsa bile yönetici olmayan hesap hiçbir şey değiştiremez; bu ek önlem.)

## 3. Bağlantı bilgilerini Claude'a ver

**Project Settings** → **API Keys** (ya da proje ana sayfasındaki **Connect** düğmesi) sayfasından iki değeri kopyala:

- **Project URL** – `https://xxxx.supabase.co` gibi
- **Publishable key** (`sb_publishable_...`) – eski adıyla **anon public** anahtarı

İkisi de herkese açık değerlerdir, tarayıcıda zaten görünürler. **`service_role` / `secret` anahtarı ve veritabanı şifresini kimseyle paylaşma.**

Claude bu iki değeri depodaki `.env` dosyasına yazınca site ve panel veritabanına bağlanır.

## Bilgisayarında (localhost) çalışırken

`npm run dev` ile açtığın site de aynı veritabanına bağlanır. Panelde (`http://localhost:4321/cello/admin/`)
yaptığın değişiklik **canlı sitede de anında** görünür; ayrıca dosya kaydetmek ya da GitHub'a göndermek gerekmez.
Kod değişiklikleri (tasarım vb.) ise eskisi gibi GitHub'a gönderilince yayına girer.

## Yedek

Panel → **Yedek** sekmesinden `places.json` indirilebilir. Veritabanına ulaşılamazsa site depodaki
`src/data/places.json` dosyasıyla açılır; zaman zaman indirdiğin yedeği bu dosyanın yerine koymak iyi olur.
İleride bunu her ay otomatik yapan bir GitHub görevi ekleyeceğiz (Google puanlarını güncelleyen görevle birlikte).

## Dosyalar

| Dosya | Ne yapıyor |
|---|---|
| `supabase/schema.sql` | Tablolar (`places`, `cats`, `admins`) ve güvenlik kuralları |
| `supabase/seed.sql` | İlk veri aktarımı (`node scripts/make-seed.mjs` ile `places.json`'dan üretilir) |
| `src/lib/config.ts` | Supabase adresi ve herkese açık anahtar (`.env` dosyasından okunur) |
| `src/lib/db.ts` | Veritabanı satırı ↔ site verisi çevirisi, sitenin veriyi okuması |
| `src/pages/admin.astro` | Panel sayfasının iskeleti |
| `src/scripts/admin.ts` | Panelin beyni: giriş, mekan formu, konum seçme haritası, kategoriler, yedek |

## Yöneticiler (panelden)

`supabase/03-yoneticiler.sql` çalıştırıldıktan sonra panelde **Yöneticiler** sekmesi açılır:

- E-posta ekle → o e-postayla hesap varsa hemen yönetici olur; yoksa davet listesine girer.
- Davetli kişi panelde **Davet edildim, hesap oluştur** ile aynı e-postayla kaydolur ve kendiliğinden yönetici olur.
- Kendini çıkaramazsın (panele kimse giremez hale gelmesin diye).

Supabase ayarı (Authentication → Sign In / Providers → Email): **Allow new users to sign up** açık, **Confirm email** kapalı olmalı.
Davetli olmayan biri hesap açsa bile hiçbir şeyi değiştiremez; yetkiyi `admins` tablosu belirler.

## Kullanıcı adı + şifreyle kullanıcılar (04)

`supabase/04-kullanicilar.sql` dosyasını SQL Editor'da bir kez çalıştır. Sonra panelde **Yöneticiler** sekmesinden
kullanıcı adı, ad ve şifre yazıp **Ekle**'ye bas; hesap anında açılır, hiçbir e-posta gitmez. Kişi panele bu kullanıcı adı
ve şifreyle girer. Şifresini unutursa listede **Şifre belirle** ile yenisini verirsin. Kullanıcı ekleme, çıkarma ve başkasının
şifresini değiştirme yalnızca site sahibinde (ilk yönetici); diğer yöneticiler mekan, mühür, fotoğraf ve kategorilerde aynı yetkilere sahiptir.
