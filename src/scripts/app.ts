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
import { defaultDir, filterPlaces, fmtChef, fmtCount, fmtRating, hasChef, hasRating, safeUrl, sortPlaces, weightedScore } from '../lib/places';

const PLACES = placesJson as Place[];
const CATS = catsJson as Category[];
const catById = new Map(CATS.map((c) => [c.id, c]));
const colorOf = (p: Place) => catById.get(p.cat)?.color ?? '#888';
const GROUPS: [Group | 'hepsi', string][] = [['yemek', 'Restoranlar'], ['tesis', 'Sosyal tesisler'], ['gezi', 'Rotalar'], ['hepsi', 'Hepsi']];
const mobile = matchMedia('(max-width: 860px)');

// ---------- Durum ----------
const S = {
  grp: 'yemek' as Group | 'hepsi',
  cats: new Set<string>(),
  il: '',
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
  $('grp').replaceChildren(...GROUPS.map(([k, l]) =>
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(S.grp === k), onclick: () => { S.grp = k; S.cats.clear(); fitNext = true; render(); } }, l)));

  const cnt = new Map<string, number>();
  for (const p of PLACES) if (p.il && (S.grp === 'hepsi' || catById.get(p.cat)?.grp === S.grp)) cnt.set(p.il, (cnt.get(p.il) ?? 0) + 1);
  if (S.il && !cnt.has(S.il)) S.il = '';
  $<HTMLSelectElement>('il').replaceChildren(el('option', { value: '' }, 'Tüm şehirler'),
    ...[...cnt].sort((a, b) => b[1] - a[1]).map(([il, n]) => el('option', { value: il, selected: il === S.il }, `${il} (${n})`)));

  const cc = new Map<string, number>();
  for (const p of PLACES) if (!S.il || p.il === S.il) cc.set(p.cat, (cc.get(p.cat) ?? 0) + 1);
  $('chips').replaceChildren(
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(!S.cats.size), onclick: () => { S.cats.clear(); fitNext = true; render(); } }, 'Tüm mutfaklar'),
    ...CATS.filter((c) => S.grp === 'hepsi' || c.grp === S.grp).map((c) =>
      el('button', { type: 'button', class: 'chip', 'aria-pressed': String(S.cats.has(c.id)), onclick: () => { S.cats.has(c.id) ? S.cats.delete(c.id) : S.cats.add(c.id); fitNext = true; render(); } },
        dot(c.color), c.name, el('span', { class: 'text-[11.5px] opacity-60 tabular-nums' }, cc.get(c.id) ?? 0))));

  $<HTMLSelectElement>('sort').value = S.sort;
  $('chefOnly').setAttribute('aria-pressed', String(S.chefOnly));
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
  ['', null, 'w-10'], ['Restoran', 'name', ''], ['Mutfak', 'cat', 'max-md:hidden'], ['Konum', 'ilce', 'max-sm:hidden'],
  ['Google', 'rating', 'text-right'], ['Yorum', 'reviews', 'text-right max-sm:hidden'], ['Ağırlıklı', 'score', 'text-right max-md:hidden'],
  ['Mühür', 'chef', 'text-right'], ['', null, 'max-sm:hidden'],
];
function renderTable(list: Place[]) {
  $('lTitle').textContent = { yemek: 'Restoranlar', tesis: 'Sosyal tesisler', gezi: 'Rotalar', hepsi: 'Tüm yerler' }[S.grp];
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

/** Noktaları ve mühür halkasını haritaya ekler. Tema değişince stil sıfırlandığı için tekrar çağrılır. */
function addPlaceLayers() {
  const m = map!;
  m.addSource('places', { type: 'geojson', data: toGeo([]) });
  // Mühürlü (şefin puan verdiği) yerlerin etrafında ince pirinç halka
  m.addLayer({
    id: 'chef-ring', type: 'circle', source: 'places', filter: ['get', 'chef'],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 7, 14, 13], 'circle-color': 'transparent', 'circle-stroke-color': cssVar('--color-seal'), 'circle-stroke-width': 1.5 },
  });
  const bg = cssVar('--color-bg');
  const hi = isLight() ? '#0a0a0a' : '#ffffff';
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
  const pts = list.filter((p) => p.lat != null);
  if (fitNext && pts.length && !$('vMap').hidden) {
    fitNext = false;
    const ist = pts.filter((p) => p.il === 'İstanbul');
    const use = !S.il && ist.length > pts.length * 0.6 ? ist : pts;
    const b = new LngLatBounds();
    use.forEach((p) => b.extend([p.lng!, p.lat!]));
    map.fitBounds(b, { padding: mobile.matches ? 30 : 60, maxZoom: 15, duration: 0 });
  }
}

// ---------- Yer kartı ----------
function cardContent(p: Place) {
  const c = catById.get(p.cat);
  const u = safeUrl(p.url);
  return [
    el('button', { type: 'button', class: 'absolute top-3 right-3 grid size-9 place-items-center rounded-full text-mute hover:bg-surface-2 hover:text-ink', 'aria-label': 'Kapat', onclick: () => deselect() }, '✕'),
    el('div', { class: 'mx-auto mb-3 h-1 w-10 rounded-full bg-line min-[861px]:hidden', 'aria-hidden': 'true' }),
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
function moveTabIndicator() {
  const a = location.hash === '#list' ? $('tList') : $('tMap');
  const ind = $('tabInd');
  ind.style.width = `${a.offsetWidth}px`;
  ind.style.transform = `translateX(${a.offsetLeft}px)`;
}
function applyRoute() {
  const list = location.hash === '#list';
  $('vMap').hidden = list;
  $('vList').hidden = !list;
  document.querySelector('footer')!.hidden = !list;
  for (const t of [$('tMap'), $('tList')]) t.removeAttribute('aria-current');
  (list ? $('tList') : $('tMap')).setAttribute('aria-current', 'page');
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
$<HTMLSelectElement>('il').addEventListener('change', (e) => { S.il = (e.target as HTMLSelectElement).value; fitNext = true; render(); });
$<HTMLSelectElement>('sort').addEventListener('change', (e) => { S.sort = (e.target as HTMLSelectElement).value as SortKey; S.dir = defaultDir(S.sort); render(); });
let qt: number | undefined;
$<HTMLInputElement>('q').addEventListener('input', (e) => { clearTimeout(qt); qt = window.setTimeout(() => { S.q = (e.target as HTMLInputElement).value; render(); }, 150); });
$('chefOnly').addEventListener('click', () => { S.chefOnly = !S.chefOnly; fitNext = true; render(); });
$('themeBtn').addEventListener('click', toggleTheme);
$('tog').addEventListener('click', () => setFull(!$('vMap').classList.contains('full')));
$('listBtn').addEventListener('click', openDrawer);
$('sideX').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeDrawer(); deselect(); } });
new ResizeObserver(measureHeader).observe($('filters'));
addEventListener('resize', () => { measureHeader(); moveTabIndicator(); });

// ---------- Başlangıç ----------
if (!['#map', '#list'].includes(location.hash)) history.replaceState(null, '', location.hash === '#liste' ? '#list' : '#map');
try { if (localStorage.getItem('full') && !mobile.matches) setFull(true); } catch { /* yok say */ }
paintThemeButton();
measureHeader();
render();
applyRoute();
initMap();
document.fonts?.ready.then(moveTabIndicator);
