# Cellocation

Seçilmiş restoranlar, sosyal tesisler ve rotalar: **Cellocation Map** (sokaklı harita) ve **Cellocation List** (sıralanabilir liste).
Google puanının yanında, şefin kendi deneyimine dayanan ayrı bir **Cellocation puanı** (1–10) bulunur; Google puanını etkilemez.
Yayın adresi: https://celilozyurt.github.io/cello/

## Kullanılan teknolojiler

| Parça | Teknoloji | Görevi |
|---|---|---|
| Çatı | [Astro](https://astro.build) | Sayfaları bileşenlerden kurar, sonunda hızlı bir statik siteye derler |
| Dil | TypeScript | JavaScript'e tip kontrolü ekler, hataları erkenden yakalar |
| Tasarım | [Tailwind CSS](https://tailwindcss.com) | Hazır stil sınıflarıyla tutarlı, mobil uyumlu görünüm |
| Harita | [MapLibre GL](https://maplibre.org) + [OpenFreeMap](https://openfreemap.org) | Anahtar ve ücret gerektirmeyen sokaklı vektör harita |
| Yayın | GitHub Actions + GitHub Pages | `main` dalına her gönderimde siteyi derleyip yayınlar |

## Klasörler

```
src/
  data/places.json   ← yerler (ad, kategori, konum, il/ilçe, Google puanı, yorum sayısı)
  data/cats.json     ← kategoriler ve renkleri
  lib/types.ts       ← veri tipleri (bir "yer" hangi alanlardan oluşur)
  lib/places.ts      ← filtreleme, sıralama, ağırlıklı puan hesapları
  scripts/app.ts     ← tarayıcıda çalışan kod: harita, yan liste, tablo, filtreler
  pages/index.astro  ← ana sayfanın iskeleti
  layouts/Base.astro ← tüm sayfaların ortak <head> kısmı
  styles/global.css  ← tema renkleri ve genel stil
public/              ← olduğu gibi kopyalanan dosyalar (favicon, robots.txt)
.github/workflows/   ← otomatik yayın iş akışı
```

## Kendi bilgisayarında çalıştırmak

Adım adım Windows rehberi: [docs/KURULUM.md](docs/KURULUM.md). Kısaca (Node.js 22 kurulu olmalı):

```bash
npm install      # paketleri kur (bir kere)
npm run dev      # http://localhost:4321/cello adresinde canlı önizleme
npm run build    # yayın için dist/ klasörüne derle
```

Site arama motorlarına kapalıdır (`robots.txt` ve `noindex`); sadece linki bilenler ulaşır.

## Yönetim paneli

Mekan ekleme, düzenleme ve Cellocation Mührü verme: `/cello/admin/`. Kurulum adımları: [docs/PANEL.md](docs/PANEL.md).
