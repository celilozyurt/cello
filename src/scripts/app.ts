// ============================================================
// Cellocation – tarayıcıda çalışan kod
// Akış: kullanıcı bir şeye dokunur → durum (S) değişir → render() ekranı yeniden çizer.
// ============================================================
import { Map as MapLibre, NavigationControl, LngLatBounds, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
// MapLibre harita parçalarını ayrı bir "worker" dosyasında işler; Vite'ın onu paketleyip adresini vermesini istiyoruz.
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection, Point } from 'geojson';

import placesJson from '../data/places.json';
import catsJson from '../data/cats.json';
import type { Category, Group, Place, SortKey } from '../lib/types';
import { loadPublicData } from '../lib/db';
import { defaultDir, filterPlaces, fmtChef, fmtCount, fmtRating, hasChef, hasRating, safeUrl, sortPlaces, weightedScore } from '../lib/places';

// İlk açılışta dosyadaki veri anında gösterilir; veritabanı bağlıysa güncel veri gelince yerine geçer.
let PLACES = placesJson as Place[];
let CATS = catsJson as Category[];
let catById = new Map(CATS.map((c) => [c.id, c]));
const colorOf = (p: Place) => catById.get(p.cat)?.color ?? '#888';
const GROUP_TITLE: Record<Group | 'hepsi', string> = { yemek: 'Cellocation Noktaları', tesis: 'Sosyal Tesisler', gezi: 'Gezi Rotaları', hepsi: 'Tüm yerler' };
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const mobile = matchMedia('(max-width: 860px)');

// ---------- Durum ----------
const S = {
  grp: 'yemek' as Group | 'hepsi',
  cats: new Set<string>(),
  il: '',
  ilce: '',
  q: '',
  chefOnly: false,
  sort: 'name' as SortKey,
  dir: 1 as 1 | -1,
  active: null as string | null,
};

// ---------- Küçük yardımcılar ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Güvenli eleman oluşturucu: metinleri her zaman "metin" olarak ekler, HTML olarak değil. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: unknown[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}
const dot = (color: string, size = 8) => el('i', { class: 'inline-block shrink-0 rounded-full', style: `width:${size}px;height:${size}px;background:${color}` });
const stars = (p: Place) => hasRating(p) ? el('span', { class: 'tabular-nums' }, el('span', { class: 'text-gold' }, '★ '), fmtRating(p.rating)) : null;
const chefBadge = (p: Place) => hasChef(p) ? el('span', { class: 'seal', title: 'Cellocation Mührü: bizzat denenip verilen puan' }, fmtChef(p.chef)) : null;

const current = () => sortPlaces(filterPlaces(PLACES, S, catById), S.sort, S.dir, catById);

// ---------- Filtre çubuğu ----------
function renderFilters() {
  // Üst menüdeki bölümler
  for (const b of document.querySelectorAll<HTMLButtonElement>('#sections [data-grp], #explorePop [data-grp]')) b.setAttribute('aria-current', String(b.dataset.grp === S.grp));
  // Keşfet'ten bir bölüm seçiliyse düğmede onun adı yazar
  const sub = S.grp === 'tesis' || S.grp === 'gezi';
  $('exploreBtn').setAttribute('aria-current', String(sub));
  $('exploreTx').textContent = sub ? GROUP_TITLE[S.grp] : 'Keşfet';

  const inGrp = (p: Place) => S.grp === 'hepsi' || catById.get(p.cat)?.grp === S.grp;

  // Şehir: o bölümde yer olan şehirler, çoktan aza
  const cnt = new Map<string, number>();
  for (const p of PLACES) if (p.il && inGrp(p)) cnt.set(p.il, (cnt.get(p.il) ?? 0) + 1);
  if (S.il && !cnt.has(S.il)) S.il = '';
  $<HTMLSelectElement>('il').replaceChildren(el('option', { value: '' }, 'Tüm şehirler'),
    ...[...cnt].sort((a, b) => b[1] - a[1]).map(([il, n]) => el('option', { value: il, selected: il === S.il }, `${il} (${n})`)));

  // İlçe: sadece bir şehir seçiliyken görünür
  const ic = new Map<string, number>();
  if (S.il) for (const p of PLACES) if (p.il === S.il && p.ilce && inGrp(p)) ic.set(p.ilce, (ic.get(p.ilce) ?? 0) + 1);
  if (S.ilce && !ic.has(S.ilce)) S.ilce = '';
  $('ilceWrap').hidden = ic.size < 2;
  $<HTMLSelectElement>('ilce').replaceChildren(el('option', { value: '' }, 'Tüm ilçeler'),
    ...[...ic].sort((a, b) => a[0].localeCompare(b[0], 'tr')).map(([n, c]) => el('option', { value: n, selected: n === S.ilce }, `${n} (${c})`)));

  // Mutfak: sadece birden fazla kategorisi olan bölümde (Cellocation Noktaları)
  const cats = CATS.filter((c) => S.grp === 'hepsi' || c.grp === S.grp);
  $('catBtn').hidden = cats.length < 2;
  const n = S.cats.size;
  $('catTx').textContent = n === 0 ? 'Tüm mutfaklar' : n === 1 ? catById.get([...S.cats][0])!.name : `${n} mutfak`;
  $('catBtn').toggleAttribute('data-on', n > 0);
  const cc = new Map<string, number>();
  for (const p of PLACES) if ((!S.il || p.il === S.il) && (!S.ilce || p.ilce === S.ilce)) cc.set(p.cat, (cc.get(p.cat) ?? 0) + 1);
  $('catList').replaceChildren(...cats.map((c) => {
    const on = S.cats.has(c.id);
    return el('button', {
      type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(on),
      class: 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[14px] text-ink transition-colors hover:bg-surface-2',
      onclick: () => { on ? S.cats.delete(c.id) : S.cats.add(c.id); fitNext = true; render(); },
    },
      dot(c.color, 10), el('span', { class: 'flex-1' }, c.name),
      el('span', { class: 'text-[12px] text-mute tabular-nums' }, cc.get(c.id) ?? 0),
      el('span', { class: `grid size-5 place-items-center rounded-md border-[1.5px] text-[12px] ${on ? 'border-accent bg-accent text-white' : 'border-line-2 text-transparent'}`, 'aria-hidden': 'true' }, '✓'));
  }));

  $<HTMLSelectElement>('sort').value = S.sort;
  $('chefOnly').setAttribute('aria-pressed', String(S.chefOnly));
}

// ---------- Mutfak paneli ----------
function openCats() {
  const pop = $('catPop');
  pop.hidden = false; $('catScrim').hidden = false;
  $('catBtn').setAttribute('aria-expanded', 'true');
  if (!mobile.matches) {
    const r = $('catBtn').getBoundingClientRect();
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 16)}px`;
  } else { pop.style.top = ''; pop.style.left = ''; }
  pop.classList.remove('rise'); void pop.offsetWidth; pop.classList.add('rise');
}
// ---------- Hesap düğmesi ----------
// Panelde giriş yapıldıysa Supabase oturumu bu tarayıcıda saklanır; ana sayfa onu okuyup baş harfi gösterir.
function paintAccount() {
  let email = '';
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    if (key) email = JSON.parse(localStorage.getItem(key) ?? '{}')?.user?.email ?? '';
    email = email.replace('@cellocation.local', '');
  } catch { /* oturum okunamazsa giriş düğmesi kalır */ }
  $('loginBtn').hidden = Boolean(email);
  $('acctBtn').hidden = !email;
  $('addBtn').hidden = !email;
  if (email) {
    $('acctBtn').textContent = email[0]!.toLocaleUpperCase('tr');
    $('acctBtn').title = email;
    $('acctEmail').textContent = email;
  }
}
function openAcct() {
  const pop = $('acctPop');
  pop.hidden = false; $('catScrim').hidden = false;
  $('acctBtn').setAttribute('aria-expanded', 'true');
  const r = $('acctBtn').getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.left = `${Math.max(16, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 16))}px`;
  pop.classList.remove('rise'); void pop.offsetWidth; pop.classList.add('rise');
}
function closeAcct() {
  if ($('acctPop').hidden) return;
  $('acctPop').hidden = true; $('catScrim').hidden = true;
  $('acctBtn').setAttribute('aria-expanded', 'false');
}

// ---------- Keşfet menüsü ----------
function openExplore() {
  const pop = $('explorePop');
  pop.hidden = false; $('catScrim').hidden = false;
  $('exploreBtn').setAttribute('aria-expanded', 'true');
  const r = $('exploreBtn').getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.left = `${Math.max(16, Math.min(r.left, innerWidth - pop.offsetWidth - 16))}px`;
  pop.classList.remove('rise'); void pop.offsetWidth; pop.classList.add('rise');
}
function closeExplore() {
  if ($('explorePop').hidden) return;
  $('explorePop').hidden = true; $('catScrim').hidden = true;
  $('exploreBtn').setAttribute('aria-expanded', 'false');
}

function closeCats() {
  if ($('catPop').hidden) return;
  $('catPop').hidden = true; $('catScrim').hidden = true;
  $('catBtn').setAttribute('aria-expanded', 'false');
}

// ---------- Yan liste ----------
function renderSide(list: Place[]) {
  const label = $<HTMLSelectElement>('sort').selectedOptions[0]?.textContent ?? '';
  $('sideHd').textContent = `${list.length} yer · ${label}`;
  $('listCnt').textContent = String(list.length);
  $('sideList').replaceChildren(...list.map((p) =>
    el('button', {
      type: 'button', 'data-id': p.id,
      class: 'group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-5 py-3.5 text-left transition-colors hover:bg-surface data-[on]:bg-surface',
      onclick: () => { closeDrawer(); select(p.id); },
    },
      el('span', { class: 'min-w-0' },
        el('span', { class: 'block truncate font-display text-[15.5px] font-semibold leading-snug text-ink' }, p.name),
        el('span', { class: 'mt-0.5 flex items-center gap-1.5 text-[12.5px] text-mute' }, dot(colorOf(p)), [catById.get(p.cat)?.name, p.ilce].filter(Boolean).join(' · '))),
      el('span', { class: 'flex flex-col items-end gap-1 text-[13px] text-ink' }, stars(p) ?? el('span', { class: 'text-mute' }, '–'), chefBadge(p)))));
  markSide();
}
function markSide(scroll = false) {
  for (const b of $('sideList').children as HTMLCollectionOf<HTMLElement>) {
    const on = b.dataset.id === S.active;
    b.toggleAttribute('data-on', on);
    // Mobilde sayfayı kaydırma (eski hatanın sebebi buydu); sadece masaüstünde listeyi seçilen yere getir.
    if (on && scroll && !mobile.matches) b.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

// ---------- Mobil çekmece (liste) ----------
function openDrawer() { $('side').classList.add('open'); $('scrim').hidden = false; }
function closeDrawer() { $('side').classList.remove('open'); $('scrim').hidden = true; }

// ---------- Tablo (Cellocation List) ----------
const COLS: [string, SortKey | null, string][] = [
  ['', null, 'w-10'], ['Mekan', 'name', ''], ['Kategori', 'cat', 'max-md:hidden'], ['Konum', 'ilce', 'max-sm:hidden'],
  ['Google', 'rating', 'text-right'], ['Yorum', 'reviews', 'text-right max-sm:hidden'], ['Ağırlıklı', 'score', 'text-right max-md:hidden'],
  ['Mühür', 'chef', 'text-right'], ['', null, 'max-sm:hidden'],
];
function renderTable(list: Place[]) {
  $('lTitle').textContent = GROUP_TITLE[S.grp];
  $('lEmpty').hidden = list.length > 0;
  $('lEmpty').textContent = 'Bu filtreyle eşleşen yer yok.';
  const td = 'border-b border-line px-3 py-4 align-middle';
  const head = el('thead', {}, el('tr', {}, COLS.map(([l, k, cls]) =>
    el('th', { scope: 'col', lang: 'en', class: `sticky top-0 z-10 border-b border-line-2 bg-bg p-0 font-display text-[11px] font-bold tracking-[.08em] whitespace-nowrap text-mute uppercase ${cls}`, 'aria-sort': k && S.sort === k ? (S.dir > 0 ? 'ascending' : 'descending') : null },
      k ? el('button', {
        type: 'button', class: `min-h-11 px-3 uppercase tracking-[.08em] transition-colors hover:text-ink ${S.sort === k ? 'text-ink' : ''}`,
        onclick: () => { if (S.sort === k) S.dir = (S.dir * -1) as 1 | -1; else { S.sort = k; S.dir = defaultDir(k); } render(); },
      }, l, S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : '') : null))));
  const body = el('tbody', {}, list.map((p, i) => {
    const u = safeUrl(p.url);
    return el('tr', { class: 'cursor-pointer transition-colors hover:bg-surface', onclick: (e: Event) => { if (!(e.target as HTMLElement).closest('a')) openOnMap(p.id); } },
      el('td', { class: `${td} text-[12px] text-mute tabular-nums` }, String(i + 1).padStart(2, '0')),
      el('td', { class: td },
        el('div', { class: 'font-display text-[16px] font-semibold leading-snug text-ink' }, p.name,
          p.closed ? el('span', { class: 'ml-2 align-middle font-sans text-[11px] font-normal text-danger' }, p.closed) : null),
        el('div', { class: 'mt-0.5 flex items-center gap-1.5 text-[12.5px] text-mute md:hidden' }, dot(colorOf(p)), [catById.get(p.cat)?.name, p.ilce].filter(Boolean).join(' · ')),
        p.chefNote ? el('div', { class: 'mt-1 text-[13px] text-seal italic' }, `“${p.chefNote}”`) : null),
      el('td', { class: `${td} text-[13px] text-mute max-md:hidden` }, el('span', { class: 'inline-flex items-center gap-2 whitespace-nowrap' }, dot(colorOf(p)), catById.get(p.cat)?.name ?? '–')),
      el('td', { class: `${td} text-[13px] text-mute max-sm:hidden` }, [p.ilce, p.il].filter(Boolean).join(', ') || '–'),
      el('td', { class: `${td} text-right whitespace-nowrap` }, stars(p) ?? el('span', { class: 'text-mute' }, '–')),
      el('td', { class: `${td} text-right text-mute tabular-nums max-sm:hidden` }, fmtCount(p.reviews)),
      el('td', { class: `${td} text-right text-mute tabular-nums max-md:hidden` }, hasRating(p) ? weightedScore(p).toLocaleString('tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–'),
      el('td', { class: `${td} text-right` }, chefBadge(p) ?? el('span', { class: 'text-mute' }, '–')),
      el('td', { class: `${td} text-right whitespace-nowrap max-sm:hidden` }, u ? el('a', { href: u, target: '_blank', rel: 'noopener', class: 'btn-sm' }, 'Google ↗') : null));
  }));
  $('tbl').replaceChildren(head, body);
}

// ---------- Tema (koyu / açık) ----------
const isLight = () => document.documentElement.dataset.theme === 'light';
const mapStyleUrl = () => `https://tiles.openfreemap.org/styles/${isLight() ? 'positron' : 'dark'}`;
const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function paintThemeButton() {
  const light = isLight();
  $('themeTx').textContent = light ? 'Koyu Mod' : 'Açık Mod';
  $('icSun').classList.toggle('hidden', light);
  $('icMoon').classList.toggle('hidden', !light);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#ffffff' : '#0b0d11');
}
function toggleTheme() {
  const next = isLight() ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* yok say */ }
  paintThemeButton();
  // Harita stilini değiştir; katmanlar 'style.load' olayında yeniden eklenir
  if (map) { mapReady = false; map.setStyle(mapStyleUrl(), { diff: false }); }
}

// ---------- Harita ----------
let map: MapLibre | null = null;
let mapReady = false;
let fitNext = true;
let firstFit = true;

/** İlçe sınırları, noktalar ve mühür simgesi. Tema değişince stil sıfırlandığı için tekrar çağrılır. */
async function addPlaceLayers() {
  const m = map!;
  const light = isLight();
  // İlçe sınırları: harita verisinde (OpenMapTiles) zaten var; Türkiye'de ilçeler admin_level 6.
  // Sadece bir şehir seçiliyken görünür (updateMap ayarlıyor).
  if (m.getSource('openmaptiles')) {
    m.addLayer({
      id: 'ilce-lines', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', minzoom: 7,
      filter: ['all', ['==', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]],
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: {
        'line-color': light ? 'rgba(36,83,201,.45)' : 'rgba(143,178,242,.5)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.8, 13, 1.8],
        'line-dasharray': [3, 2],
      },
    });
  }
  m.addSource('places', { type: 'geojson', data: toGeo([]) });
  const bg = cssVar('--color-bg');
  const hi = light ? '#0a0a0a' : '#ffffff';
  m.addLayer({
    id: 'places', type: 'circle', source: 'places',
    paint: {
      'circle-color': ['get', 'color'],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3.5, 14, ['case', ['get', 'active'], 10, 7]],
      'circle-stroke-color': ['case', ['get', 'active'], hi, bg],
      'circle-stroke-width': ['case', ['get', 'active'], 3, 1.5],
    },
  });
  mapReady = true;
  updateMap(current());
  // Mühürlü yerlerin noktasının sağ üstünde küçük Cellocation simgesi
  try {
    if (!m.hasImage('seal')) m.addImage('seal', (await m.loadImage(`${BASE}/brand/mark-64.png`)).data, { pixelRatio: 2 });
    if (!m.getLayer('seal')) m.addLayer({
      id: 'seal', type: 'symbol', source: 'places', filter: ['get', 'chef'],
      layout: {
        'icon-image': 'seal', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 14, 0.85],
        'icon-offset': [14, -14],
      },
    });
  } catch { /* simge yüklenemezse noktalar yine görünür */ }
}

function initMap() {
  setWorkerUrl(mapWorkerUrl);
  map = new MapLibre({
    container: 'map',
    style: mapStyleUrl(),
    center: [28.98, 41.03], zoom: 10,
    attributionControl: { compact: true },
  });
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  map.on('style.load', addPlaceLayers);
  map.on('load', () => {
    map!.on('mouseenter', 'places', () => (map!.getCanvas().style.cursor = 'pointer'));
    map!.on('mouseleave', 'places', () => (map!.getCanvas().style.cursor = ''));
    // Noktaya dokununca kartı aç; boş yere dokununca kapat
    // Parmakla dokunmak fareden daha az isabetli: dokunulan yerin çevresindeki (±16 px) en yakın noktayı seç.
    map!.on('click', (e) => {
      if (!mapReady) return;
      const r = mobile.matches ? 16 : 8;
      const { x, y } = e.point;
      const hits = map!.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ['places'] });
      let best: (typeof hits)[number] | undefined;
      let bestD = Infinity;
      for (const f of hits) {
        const [lng, lat] = (f.geometry as Point).coordinates;
        const pt = map!.project([lng, lat]);
        const d = (pt.x - x) ** 2 + (pt.y - y) ** 2;
        if (d < bestD) { bestD = d; best = f; }
      }
      if (best?.properties?.id) select(String(best.properties.id), false);
      else deselect();
    });
  });
}
function toGeo(list: Place[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: list.filter((p) => p.lat != null && p.lng != null).map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lng!, p.lat!] },
      properties: { id: p.id, color: colorOf(p), active: p.id === S.active, chef: hasChef(p) },
    })),
  };
}
function updateMap(list: Place[]) {
  if (!map || !mapReady) return;
  (map.getSource('places') as GeoJSONSource).setData(toGeo(list));
  if (map.getLayer('ilce-lines')) map.setLayoutProperty('ilce-lines', 'visibility', S.il ? 'visible' : 'none');
  const pts = list.filter((p) => p.lat != null);
  if (fitNext && pts.length && !$('vMap').hidden) {
    fitNext = false;
    const ist = pts.filter((p) => p.il === 'İstanbul');
    const use = !S.il && ist.length > pts.length * 0.6 ? ist : pts;
    const b = new LngLatBounds();
    use.forEach((p) => b.extend([p.lng!, p.lat!]));
    map.fitBounds(b, { padding: mobile.matches ? 30 : 60, maxZoom: 15, duration: firstFit ? 0 : 800 });
    firstFit = false;
  }
}

// ---------- Yer kartı ----------
function cardContent(p: Place) {
  const c = catById.get(p.cat);
  const u = safeUrl(p.url);
  const photo = safeUrl(p.photo ?? '');
  return [
    el('button', { type: 'button', class: 'absolute top-3 right-3 z-10 grid size-9 place-items-center rounded-full bg-surface/80 text-ink backdrop-blur hover:bg-surface-2', 'aria-label': 'Kapat', onclick: () => deselect() }, '✕'),
    el('div', { class: 'mx-auto mb-3 h-1 w-10 rounded-full bg-line min-[861px]:hidden', 'aria-hidden': 'true' }),
    // Panelden yüklenen mekan fotoğrafı: kartın üstünde, kenardan kenara
    photo ? el('div', { class: '-mx-5 -mt-5 mb-4 aspect-[16/9] overflow-hidden rounded-t-2xl bg-surface-2 max-[860px]:mt-0 max-[860px]:rounded-none' },
      el('img', { src: photo, alt: p.name, loading: 'lazy', decoding: 'async', class: 'size-full object-cover opacity-0 transition-opacity duration-500', onload: (e: Event) => (e.target as HTMLElement).classList.remove('opacity-0') })) : null,
    el('div', { class: 'flex items-center gap-2 pr-10 text-[11.5px] tracking-[.08em] text-mute uppercase' }, dot(colorOf(p)), c?.name ?? 'Kategorisiz',
      p.closed ? el('span', { class: 'tracking-normal normal-case text-danger' }, `· ${p.closed}`) : null),
    el('h3', { class: 'mt-2 pr-8 text-[24px] leading-tight text-ink' }, p.name),
    el('div', { class: 'mt-1 text-[13px] text-mute' }, [p.gcat, [p.ilce, p.il].filter(Boolean).join(', ')].filter(Boolean).join(' · ')),
    el('div', { class: 'mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-[14px]' },
      hasRating(p) ? el('span', {}, el('span', { class: 'text-gold' }, '★ '), el('b', { class: 'font-semibold' }, fmtRating(p.rating)), el('span', { class: 'text-mute' }, ` · ${fmtCount(p.reviews)} Google yorumu`)) : null,
      chefBadge(p)),
    p.chefNote ? el('p', { class: 'mt-3 border-l-2 border-seal pl-3 text-[15px] leading-snug text-seal italic' }, `“${p.chefNote}”`) : null,
    p.note ? el('p', { class: 'mt-3 text-[13.5px] text-mute' }, p.note) : null,
    u ? el('div', { class: 'mt-4' }, el('a', { href: u, target: '_blank', rel: 'noopener', class: 'btn-accent' }, "Google Haritalar'da aç ↗")) : null,
  ];
}
function select(id: string, move = true) {
  const p = PLACES.find((x) => x.id === id);
  if (!p || !map) return;
  S.active = id;
  const card = $('card');
  card.replaceChildren(...cardContent(p).filter((n): n is NonNullable<typeof n> => n != null));
  card.hidden = false;
  card.classList.remove('rise'); void card.offsetWidth; card.classList.add('rise');
  if (p.lat != null && p.lng != null) {
    // Mobilde kart ekranın altını kapladığı için noktayı biraz yukarıda ortala
    const padding = mobile.matches ? { top: 40, bottom: card.offsetHeight + 20, left: 20, right: 20 } : { top: 40, bottom: 40, left: 400, right: 40 };
    if (move || mobile.matches) map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14.5), padding, duration: 600 });
  }
  markSide(true);
  updateMap(current());
}
function deselect() {
  if (!S.active) return;
  S.active = null;
  $('card').hidden = true;
  markSide();
  updateMap(current());
}
/** Listeden "haritada aç" */
function openOnMap(id: string) {
  go('#map');
  setTimeout(() => { map?.resize(); select(id); }, 350);
}

// ---------- Masaüstü: yan listeyi aç/kapa ----------
function setFull(on: boolean) {
  $('vMap').classList.toggle('full', on);
  $('side').style.visibility = on && !mobile.matches ? 'hidden' : '';
  $('togTx').textContent = on ? 'Listeyi göster' : 'Listeyi gizle';
  $('togIc').textContent = on ? '⟩' : '⟨';
  $('tog').setAttribute('aria-expanded', String(!on));
  try { localStorage.setItem('full', on ? '1' : ''); } catch { /* izin yoksa önemli değil */ }
  setTimeout(() => map?.resize(), 320);
}

// ---------- Sekmeler ve geçiş animasyonu ----------
/** Bölüm çizgisini ve Map/List zeminini seçili düğmenin altına kaydırır */
function moveTabIndicator() {
  const sec = S.grp === 'yemek' ? document.querySelector<HTMLElement>('#sections [data-grp="yemek"]') : $('exploreBtn');
  const si = $('secInd');
  if (sec) { si.style.width = `${sec.offsetWidth}px`; si.style.transform = `translateX(${sec.offsetLeft}px)`; }
  const v = location.hash === '#list' ? $('tList') : $('tMap');
  const vi = $('viewInd');
  vi.style.width = `${v.offsetWidth}px`;
  vi.style.transform = `translateX(${v.offsetLeft}px)`;
}
function applyRoute() {
  const list = location.hash === '#list';
  $('vMap').hidden = list;
  $('vList').hidden = !list;
  document.querySelector('footer')!.hidden = !list;
  $('tMap').setAttribute('aria-selected', String(!list));
  $('tList').setAttribute('aria-selected', String(list));
  moveTabIndicator();
  if (!list) requestAnimationFrame(() => { map?.resize(); updateMap(current()); });
  else { closeDrawer(); window.scrollTo({ top: 0 }); }
}
/** Görünüm değiştirirken, tarayıcı destekliyorsa yumuşak geçiş (View Transitions) kullan */
function go(hash: string) {
  if (location.hash === hash) return;
  history.pushState(null, '', hash);
  routeWithTransition();
}
function routeWithTransition() {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (d.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(applyRoute);
  else applyRoute();
}

// Harita alanının yüksekliği = ekran − (başlık + filtreler). Filtreler satır atlayınca yeniden hesapla.
function measureHeader() {
  const h = $('top').offsetHeight + $('filters').offsetHeight;
  document.documentElement.style.setProperty('--hdr', `${h}px`);
  map?.resize();
}

function render() {
  renderFilters();
  const list = current();
  renderSide(list);
  renderTable(list);
  updateMap(list);
}

// ---------- Olaylar ----------
for (const t of [$('tMap'), $('tList')]) t.addEventListener('click', (e) => { e.preventDefault(); go(t.getAttribute('href')!); });
addEventListener('popstate', routeWithTransition);
$<HTMLSelectElement>('il').addEventListener('change', (e) => { S.il = (e.target as HTMLSelectElement).value; S.ilce = ''; fitNext = true; render(); });
$<HTMLSelectElement>('ilce').addEventListener('change', (e) => { S.ilce = (e.target as HTMLSelectElement).value; fitNext = true; render(); });
for (const b of document.querySelectorAll<HTMLButtonElement>('#sections [data-grp], #explorePop [data-grp]')) b.addEventListener('click', () => {
  closeExplore();
  S.grp = b.dataset.grp as Group; S.cats.clear(); fitNext = true; deselect(); render(); moveTabIndicator();
  b.scrollIntoView({ inline: 'nearest', block: 'nearest' });
});
$('catBtn').addEventListener('click', () => ($('catPop').hidden ? openCats() : closeCats()));
$('catScrim').addEventListener('click', () => { closeCats(); closeExplore(); closeAcct(); });
$('acctBtn').addEventListener('click', () => ($('acctPop').hidden ? openAcct() : closeAcct()));
$('exploreBtn').addEventListener('click', () => ($('explorePop').hidden ? openExplore() : closeExplore()));
$('catClear').addEventListener('click', () => { S.cats.clear(); fitNext = true; render(); });
$<HTMLSelectElement>('sort').addEventListener('change', (e) => { S.sort = (e.target as HTMLSelectElement).value as SortKey; S.dir = defaultDir(S.sort); render(); });
let qt: number | undefined;
$<HTMLInputElement>('q').addEventListener('input', (e) => { clearTimeout(qt); qt = window.setTimeout(() => { S.q = (e.target as HTMLInputElement).value; render(); }, 150); });
$('chefOnly').addEventListener('click', () => { S.chefOnly = !S.chefOnly; fitNext = true; render(); });
$('themeBtn').addEventListener('click', toggleTheme);
$('tog').addEventListener('click', () => setFull(!$('vMap').classList.contains('full')));
$('listBtn').addEventListener('click', openDrawer);
$('sideX').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeCats(); closeExplore(); closeAcct(); closeDrawer(); deselect(); } });
new ResizeObserver(measureHeader).observe($('filters'));
addEventListener('resize', () => { measureHeader(); moveTabIndicator(); closeCats(); closeExplore(); closeAcct(); });

// ---------- Başlangıç ----------
if (!['#map', '#list'].includes(location.hash)) history.replaceState(null, '', location.hash === '#liste' ? '#list' : '#map');
try { if (localStorage.getItem('full') && !mobile.matches) setFull(true); } catch { /* yok say */ }
paintThemeButton();
paintAccount();
measureHeader();
render();
applyRoute();
initMap();
loadPublicData().then((d) => {
  if (!d) return;
  PLACES = d.places; CATS = d.cats; catById = new Map(CATS.map((c) => [c.id, c]));
  render();
});
document.fonts?.ready.then(moveTabIndicator);
