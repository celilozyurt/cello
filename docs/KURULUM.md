# Cellocation'ı kendi bilgisayarında çalıştırmak (Windows)

Bu rehber bir kere yapılır. Sonrasında her seferinde sadece **5. adım** yeterli.

## 1. Node.js'i kur
Node.js, sitenin derleme araçlarını (Astro, Vite) çalıştıran programdır.

1. <https://nodejs.org> adresine git, **LTS** yazan sürümü indir.
2. Kurulumu varsayılan ayarlarla bitir (hep "Next").
3. Başlat menüsünden **Terminal**'i (ya da PowerShell'i) aç ve yaz:
   ```
   node -v
   ```
   `v22.x.x` gibi bir sürüm görürsen tamam.

## 2. Git'i kur
Git, kodun geçmişini tutan ve GitHub'dan proje indirmeye yarayan araçtır.

1. <https://git-scm.com/download/win> adresinden indir, varsayılan ayarlarla kur.
2. Terminali kapatıp yeniden aç ve yaz:
   ```
   git -v
   ```

## 3. (Önerilir) Visual Studio Code'u kur
Kod dosyalarını rahat okumak ve düzenlemek için: <https://code.visualstudio.com>

## 4. Projeyi indir ve paketleri kur
Terminalde sırayla:
```
cd $HOME\Desktop
git clone https://github.com/celilozyurt/cello.git
cd cello
npm install
```
- `git clone` projeyi Masaüstü'nde **cello** klasörüne indirir.
- `npm install` gerekli paketleri (Astro, Tailwind, MapLibre…) `node_modules` klasörüne kurar. 1–2 dakika sürebilir.

## 5. Siteyi canlı önizlemeyle çalıştır
```
npm run dev
```
Tarayıcıda aç: **<http://localhost:4321/cello/>**

Şimdi bir dosyayı değiştirip kaydettiğinde site anında yenilenir. Deneme:
`src/data/cats.json` içinde bir kategorinin `"color"` değerini değiştir, kaydet, tarayıcıya bak.

Durdurmak için terminalde **Ctrl + C**.

## Sık karşılaşılan sorun
PowerShell'de `npm.ps1 cannot be loaded because running scripts is disabled` hatası görürsen bir kere şunu çalıştır, sonra tekrar dene:
```
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## Projeyi güncel tutmak
GitHub'daki son hali bilgisayarına almak için `cello` klasöründe:
```
git pull
npm install
```

> Not: Bilgisayarından GitHub'a değişiklik **göndermek** için GitHub'a giriş yapman gerekir. Bunu Claude Code'a geçtiğimizde birlikte kuracağız.
