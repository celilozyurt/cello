// Tarayıcıda çalışan kod: filtreler, sıralama, yan liste, tablo ve harita.
// Akış: kullanıcı bir şeye basar → durum (state) değişir → render() ekranı yeniden çizer.
import { Map as MapLibre, Popup, NavigationControl, LngLatBounds, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
// MapLibre harita parçalarını ayrı bir "worker" dosyasında işler. Vite'ın bu dosyayı paketleyip doğru adresini vermesini istiyoruz.
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';

import placesJson from '../data/places.json';
import catsJson from '../data/cats.json';
import type { Category, Group, Place, SortKey } from '../lib/types';
import { defaultDir, filterPlaces, fmtCount, fmtRating, hasRating, safeUrl, sortPlaces, weightedScore } from '../lib/places';

const PLACES = placesJson as Place[];
const CATS = catsJson as Category[];
const catById = new Map(CATS.map((c) => [c.id, c]));
const colorOf = (p: Place) => catById.get(p.cat)?.color ?? '#888';
const GROUPS: [Group | 'hepsi', string][] = [['yemek', 'Yemek'], ['tesis', 'Sosyal tesis'], ['gezi', 'Gezilecek'], ['hepsi', 'Hepsi']];

// ---------- Durum ----------
const S = {
  grp: 'yemek' as Group | 'hepsi',
  cats: new Set<string>(),
  il: '',
  q: '',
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
const dot = (color: string, size = 10) => el('i', { class: 'inline-block shrink-0 rounded-full', style: `width:${size}px;height:${size}px;background:${color}` });
const star = () => el('span', { class: 'text-star' }, '★ ');

const current = () => sortPlaces(filterPlaces(PLACES, S, catById), S.sort, S.dir, catById);

// ---------- Filtre çubuğu ----------
const pill = 'min-h-[38px] rounded-full px-3.5 text-sm font-semibold text-[var(--mute)] aria-pressed:bg-[var(--bg)] aria-pressed:text-[var(--ink)] aria-pressed:shadow';
const chip = 'inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[var(--line)] bg-[var(--bg)] px-3 text-sm font-medium aria-pressed:border-[var(--ink)] aria-pressed:bg-[var(--ink)] aria-pressed:text-[var(--bg)]';

function renderFilters() {
  $('grp').replaceChildren(...GROUPS.map(([k, l]) =>
    el('button', { type: 'button', class: pill, 'aria-pressed': String(S.grp === k), onclick: () => { S.grp = k; S.cats.clear(); fitNext = true; render(); } }, l)));

  // Şehir listesi: seçili gruptaki yerlerin şehirleri, çoktan aza
  const cnt = new Map<string, number>();
  for (const p of PLACES) if (p.il && (S.grp === 'hepsi' || catById.get(p.cat)?.grp === S.grp)) cnt.set(p.il, (cnt.get(p.il) ?? 0) + 1);
  if (S.il && !cnt.has(S.il)) S.il = '';
  $<HTMLSelectElement>('il').replaceChildren(el('option', { value: '' }, 'Tüm şehirler'),
    ...[...cnt].sort((a, b) => b[1] - a[1]).map(([il, n]) => el('option', { value: il, selected: il === S.il }, `${il} (${n})`)));

  // Kategori düğmeleri
  const cc = new Map<string, number>();
  for (const p of PLACES) if (!S.il || p.il === S.il) cc.set(p.cat, (cc.get(p.cat) ?? 0) + 1);
  $('chips').replaceChildren(
    el('button', { type: 'button', class: chip, 'aria-pressed': String(!S.cats.size), onclick: () => { S.cats.clear(); fitNext = true; render(); } }, 'Tümü'),
    ...CATS.filter((c) => S.grp === 'hepsi' || c.grp === S.grp).map((c) =>
      el('button', { type: 'button', class: chip, 'aria-pressed': String(S.cats.has(c.id)), onclick: () => { S.cats.has(c.id) ? S.cats.delete(c.id) : S.cats.add(c.id); fitNext = true; render(); } },
        dot(c.color), c.name, el('b', { class: 'text-xs font-semibold opacity-60' }, cc.get(c.id) ?? 0))));
  $<HTMLSelectElement>('sort').value = S.sort;
}

// ---------- Yan liste ----------
function renderSide(list: Place[]) {
  const label = $<HTMLSelectElement>('sort').selectedOptions[0]?.textContent?.replace('Sırala: ', '') ?? '';
  $('sideHd').textContent = `${list.length} yer · ${label} sırasıyla`;
  $('sideList').replaceChildren(...list.map((p) =>
    el('button', {
      type: 'button', 'data-id': p.id,
      class: 'grid w-full grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-[var(--line)] px-4 py-3 text-left hover:bg-[var(--soft)] data-[on]:bg-[var(--soft)]',
      onclick: () => focusPlace(p.id),
    },
      dot(colorOf(p), 12),
      el('span', { class: 'min-w-0' },
        el('span', { class: 'block truncate text-[15px] font-semibold' }, p.name),
        el('span', { class: 'block text-[12.5px] text-[var(--mute)]' }, [catById.get(p.cat)?.name, p.ilce].filter(Boolean).join(' · '))),
      el('span', { class: 'text-right text-sm font-bold tabular-nums whitespace-nowrap' },
        hasRating(p) ? [star(), fmtRating(p.rating)] : '–',
        el('small', { class: 'block text-xs font-medium text-[var(--mute)]' }, hasRating(p) ? fmtCount(p.reviews) : '')))));
  markSide();
}
function markSide(scroll = false) {
  for (const b of $('sideList').children as HTMLCollectionOf<HTMLElement>) {
    const on = b.dataset.id === S.active;
    b.toggleAttribute('data-on', on);
    if (on && scroll) b.scrollIntoView({ block: 'nearest' });
  }
}

// ---------- Tablo (liste görünümü) ----------
const COLS: [string, SortKey | null, boolean][] = [
  ['#', null, false], ['Ad', 'name', false], ['Kategori', 'cat', false], ['Konum', 'ilce', false],
  ['Google puanı', 'rating', true], ['Yorum', 'reviews', true], ['Ağırlıklı', 'score', true], ['', null, false],
];
function renderTable(list: Place[]) {
  const title = { yemek: 'Yemek yerleri', tesis: 'Sosyal tesisler', gezi: 'Gezilecek yerler', hepsi: 'Tüm yerler' }[S.grp];
  $('lTitle').textContent = `${title} · ${list.length}`;
  $('lEmpty').hidden = list.length > 0;
  $('lEmpty').textContent = 'Bu filtreyle eşleşen yer yok.';
  const th = 'sticky top-0 z-10 border-b-2 border-[var(--ink)] bg-[var(--bg)] p-0 text-[12.5px] font-semibold whitespace-nowrap text-[var(--mute)]';
  const td = 'border-b border-[var(--line)] px-2.5 py-3 align-middle';
  const small = 'inline-flex min-h-[34px] items-center rounded-full border border-[var(--line)] px-3 text-[13px] font-semibold no-underline';
  const head = el('thead', {}, el('tr', {}, COLS.map(([l, k, num]) =>
    el('th', { scope: 'col', class: `${th} ${num ? 'text-right' : 'text-left'}`, 'aria-sort': k && S.sort === k ? (S.dir > 0 ? 'ascending' : 'descending') : null },
      k ? el('button', {
        type: 'button', class: `min-h-11 px-2.5 font-semibold ${S.sort === k ? 'text-[var(--ink)]' : ''}`,
        onclick: () => { if (S.sort === k) S.dir = (S.dir * -1) as 1 | -1; else { S.sort = k; S.dir = defaultDir(k); } render(); },
      }, l, S.sort === k ? (S.dir > 0 ? ' ▲' : ' ▼') : '') : el('span', { class: 'px-2.5' }, l)))));
  const body = el('tbody', {}, list.map((p, i) => {
    const u = safeUrl(p.url);
    return el('tr', { class: 'hover:bg-[var(--soft)]' },
      el('td', { class: `${td} w-9 text-[var(--mute)] tabular-nums` }, i + 1),
      el('td', { class: `${td} font-semibold` }, p.name,
        p.closed ? el('span', { class: 'ml-1.5 rounded bg-red-700 px-1.5 py-px align-[2px] text-[11px] font-bold text-white' }, p.closed) : null,
        p.gcat || p.note ? el('small', { class: 'block text-[12.5px] font-normal text-[var(--mute)]' }, [p.gcat, p.note].filter(Boolean).join(' · ')) : null),
      el('td', { class: td }, el('span', { class: 'inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap' }, dot(colorOf(p), 9), catById.get(p.cat)?.name ?? '–')),
      el('td', { class: td }, [p.ilce, p.il].filter(Boolean).join(', ') || '–'),
      el('td', { class: `${td} text-right whitespace-nowrap tabular-nums` }, hasRating(p) ? [
        el('span', { class: 'mr-2 inline-block h-1.5 w-14 overflow-hidden rounded bg-[var(--line)] align-middle' },
          el('span', { class: 'block h-full rounded bg-star', style: `width:${Math.max(0, ((p.rating - 3) / 2) * 100)}%` })),
        el('b', {}, fmtRating(p.rating))] : '–'),
      el('td', { class: `${td} text-right tabular-nums` }, fmtCount(p.reviews)),
      el('td', { class: `${td} text-right tabular-nums` }, hasRating(p) ? weightedScore(p).toLocaleString('tr', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '–'),
      el('td', { class: `${td} text-right whitespace-nowrap` },
        p.lat != null ? el('button', { type: 'button', class: small, onclick: () => { location.hash = 'harita'; setTimeout(() => focusPlace(p.id), 120); } }, 'Harita') : null,
        u ? el('a', { href: u, target: '_blank', rel: 'noopener', class: `${small} ml-1` }, 'Google') : null));
  }));
  $('tbl').replaceChildren(head, body);
}

// ---------- Harita ----------
let map: MapLibre | null = null;
let mapReady = false;
let fitNext = true;
const popup = new Popup({ maxWidth: '300px', offset: 10 });
const isDark = matchMedia('(prefers-color-scheme: dark)').matches;
const STYLE = `https://tiles.openfreemap.org/styles/${isDark ? 'dark' : 'positron'}`;

function initMap() {
  setWorkerUrl(mapWorkerUrl);
  map = new MapLibre({ container: 'map', style: STYLE, center: [28.98, 41.03], zoom: 10, attributionControl: { compact: true } });
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  // Koyu harita stili açılmazsa açık stile geri dön
  map.once('error', () => { if (!mapReady && isDark) map?.setStyle('https://tiles.openfreemap.org/styles/positron'); });
  map.on('load', () => {
    mapReady = true;
    map!.addSource('places', { type: 'geojson', data: toGeo([]) });
    map!.addLayer({
      id: 'places', type: 'circle', source: 'places',
      paint: {
        'circle-color': ['get', 'color'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['get', 'big'], 5, 4], 14, ['case', ['get', 'big'], 10, 8]],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': ['case', ['get', 'active'], 4, 2],
      },
    });
    map!.on('mouseenter', 'places', () => (map!.getCanvas().style.cursor = 'pointer'));
    map!.on('mouseleave', 'places', () => (map!.getCanvas().style.cursor = ''));
    map!.on('click', 'places', (e) => { const id = e.features?.[0]?.properties?.id; if (id) focusPlace(String(id), false); });
    render();
  });
  popup.on('close', () => { S.active = null; markSide(); updateMap(current()); });
}
function toGeo(list: Place[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: list.filter((p) => p.lat != null && p.lng != null).map((p) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lng!, p.lat!] },
      properties: { id: p.id, color: colorOf(p), big: hasRating(p) && p.rating >= 4.7, active: p.id === S.active },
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
    map.fitBounds(b, { padding: 50, maxZoom: 15, duration: 0 });
  }
}
function popupContent(p: Place) {
  const c = catById.get(p.cat);
  const u = safeUrl(p.url);
  return el('div', { class: 'min-w-[220px]' },
    el('div', { class: 'mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--mute)]' }, dot(colorOf(p), 9), c?.name ?? 'Kategorisiz',
      p.closed ? el('span', { class: 'rounded bg-red-700 px-1.5 text-[11px] text-white' }, p.closed) : null),
    el('h3', { class: 'mb-1.5 text-xl font-bold' }, p.name),
    hasRating(p) ? el('div', { class: 'mb-1 font-bold tabular-nums' }, star(), fmtRating(p.rating), el('span', { class: 'font-medium text-[var(--mute)]' }, ` · ${fmtCount(p.reviews)} yorum`)) : null,
    el('div', { class: 'mb-2 text-[13px] text-[var(--mute)]' }, [p.gcat, [p.ilce, p.il].filter(Boolean).join(', ')].filter(Boolean).join(' · ')),
    p.note ? el('div', { class: 'mb-2 rounded-lg bg-[var(--soft)] px-2 py-1.5 text-sm' }, p.note) : null,
    u ? el('a', { href: u, target: '_blank', rel: 'noopener', class: 'inline-flex rounded-full bg-brand px-3 py-1.5 text-[13px] font-semibold text-white no-underline' }, "Google Haritalar'da aç") : null);
}
function focusPlace(id: string, move = true) {
  const p = PLACES.find((x) => x.id === id);
  if (!p || p.lat == null || p.lng == null || !map) return;
  S.active = id;
  if (move) map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15) });
  popup.setLngLat([p.lng, p.lat]).setDOMContent(popupContent(p)).addTo(map);
  markSide(true);
  updateMap(current());
}

// ---------- Yan listeyi aç/kapa ----------
function setFull(on: boolean) {
  $('vMap').classList.toggle('full', on);
  $('side').style.visibility = on ? 'hidden' : '';
  $('tog').textContent = on ? '☰ Listeyi göster' : '◧ Listeyi gizle';
  $('tog').setAttribute('aria-expanded', String(!on));
  try { localStorage.setItem('full', on ? '1' : ''); } catch { /* tarayıcı izin vermezse sorun değil */ }
  setTimeout(() => map?.resize(), 50);
}

// ---------- Görünüm (Harita / Liste) ----------
function route() {
  const list = location.hash === '#liste';
  $('vMap').hidden = list;
  $('vList').hidden = !list;
  $('tMap').toggleAttribute('aria-current', false);
  $('tList').toggleAttribute('aria-current', false);
  (list ? $('tList') : $('tMap')).setAttribute('aria-current', 'page');
  if (!list) setTimeout(() => { map?.resize(); render(); }, 30);
}

function render() {
  renderFilters();
  const list = current();
  renderSide(list);
  renderTable(list);
  updateMap(list);
}

// ---------- Olaylar ----------
$<HTMLSelectElement>('il').addEventListener('change', (e) => { S.il = (e.target as HTMLSelectElement).value; fitNext = true; render(); });
$<HTMLSelectElement>('sort').addEventListener('change', (e) => { S.sort = (e.target as HTMLSelectElement).value as SortKey; S.dir = defaultDir(S.sort); render(); });
let qt: number | undefined;
$<HTMLInputElement>('q').addEventListener('input', (e) => { clearTimeout(qt); qt = window.setTimeout(() => { S.q = (e.target as HTMLInputElement).value; render(); }, 150); });
$('tog').addEventListener('click', () => setFull(!$('vMap').classList.contains('full')));
addEventListener('hashchange', route);

if (!location.hash) history.replaceState(null, '', '#harita');
try { if (localStorage.getItem('full')) setFull(true); } catch { /* yok say */ }
render();
route();
initMap();
