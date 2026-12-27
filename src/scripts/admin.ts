// ============================================================
// Cellocation Panel – mekan ekleme/düzenleme, Mühür puanı, kategoriler, yedek
// Giriş Supabase Auth ile; veri değiştirme yetkisini veritabanındaki güvenlik kuralları denetler
// (supabase/schema.sql → admins tablosu). Yani biri bu sayfayı açsa bile yönetici değilse hiçbir şey değiştiremez.
// ============================================================
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Map as MapLibre, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

import { SUPABASE_KEY, SUPABASE_URL, hasDb } from '../lib/config';
import { newPassword, showLogin, slug, toEmail } from '../lib/account';
import { catFromRow, fromRow, toRow, type CatRow, type PlaceRow } from '../lib/db';
import { fmtChef, fmtRating, hasChef } from '../lib/places';
import type { Category, Group, Place } from '../lib/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: unknown[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value' && 'value' in e) (e as HTMLInputElement).value = String(v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
const dot = (color: string) => el('i', { class: 'inline-block size-2.5 shrink-0 rounded-full', style: `background:${color}` });
const lower = (s: unknown) => String(s ?? '').toLocaleLowerCase('tr');

let toastT: number | undefined;
function toast(msg: string, bad = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('!bg-danger', bad);
  t.classList.toggle('!text-white', bad);
  t.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => (t.hidden = true), 2600);
}

// ---------- Durum ----------
let sb: SupabaseClient;
let places: Place[] = [];
let cats: Category[] = [];
let catById = new Map<string, Category>();
let editing: Place | null = null;   // formdaki kayıt
let isNew = false;
const F = { q: '', grp: '' as Group | '', chef: false, nochef: false };

// ---------- Giriş ekranları ----------
function gate(title: string, text: string, login = false, setPw = false) {
  $('app').hidden = true;
  $('gate').hidden = false;
  $('gateTitle').textContent = title;
  $('gateText').textContent = text;
  $('loginForm').hidden = !login;
  $('pwForm').hidden = !setPw;
}
/** Davet ya da şifre sıfırlama e-postasındaki linkle mi gelindi? (Supabase linki adresin # kısmına type=invite/recovery ekler) */
const fromEmailLink = /type=(invite|recovery|signup|magiclink)/.test(location.hash);
const linkError = /error_code=/.test(location.hash) ? (/otp_expired/.test(location.hash) ? 'expired' : 'other') : '';

async function boot() {
  if (!hasDb()) {
    gate('Kurulum gerekli', 'Panel henüz veritabanına bağlı değil. docs/PANEL.md dosyasındaki adımlar tamamlanınca burada giriş ekranı çıkacak.');
    return;
  }
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true } });
  if (linkError) {
    const expired = linkError === 'expired';
    history.replaceState(null, '', location.pathname);
    return gate('Link geçersiz', expired ? 'E-postadaki linkin süresi dolmuş ya da daha önce kullanılmış. Aşağıdan şifrenle gir.' : 'Link açılamadı. Aşağıdan şifrenle gir.', true);
  }
  const { data } = await sb.auth.getSession();
  if (!data.session) return gate('Giriş yap', 'Cellocation paneline sadece yönetici girebilir.', true);
  if (fromEmailLink) {
    history.replaceState(null, '', location.pathname);
    return gate('Şifreni belirle', `${data.session.user.email} için panel şifresi belirle. Bundan sonra bu e-posta ve şifreyle gireceksin.`, false, true);
  }
  await enter(data.session.user.email ?? '');
}

async function enter(email: string) {
  $('who').textContent = showLogin(email);
  $('logout').hidden = false;
  const { data: adm, error: admErr } = await sb.from('admins').select('user_id').maybeSingle();
  if (admErr) return gate('Veritabanı hatası', `Yönetici kontrolü yapılamadı: ${admErr.message} (${admErr.code ?? ''}). Bu mesajı Claude'a gönder.`);
  if (!adm) return gate('Yetki yok', `Panel sadece site sahibine açık. ${showLogin(email)} hesabıyla ana sayfadan favori ekleyip puan verebilirsin.`);
  $('gate').hidden = true;
  $('app').hidden = false;
  await loadAll();
  // Ana sayfadaki hesap menüsünden "Üyeler" ile gelindiyse o sekmeyi aç
  if (location.hash === '#members') document.querySelector<HTMLButtonElement>('[data-tab="members"]')?.click();
  if (location.hash === '#new') openEditor(null);
  if (location.hash === '#password') { document.querySelector<HTMLButtonElement>('[data-tab="members"]')?.click(); setTimeout(() => $('myPw').scrollIntoView({ behavior: 'smooth' }), 300); }
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('loginErr');
  err.hidden = true;
  const email = toEmail($<HTMLInputElement>('email').value);
  const { data, error } = await sb.auth.signInWithPassword({ email, password: $<HTMLInputElement>('pass').value });
  if (error || !data.user) {
    err.textContent = !error || error.code === 'invalid_credentials' ? 'Kullanıcı adı ya da şifre hatalı.' : `Giriş yapılamadı: ${error.message}`;
    err.hidden = false;
    return;
  }
  await enter(data.user.email ?? '');
});
$('pwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('pwErr');
  const a = $<HTMLInputElement>('pw1').value, b = $<HTMLInputElement>('pw2').value;
  if (a !== b) { err.textContent = 'İki şifre aynı değil.'; err.hidden = false; return; }
  const { data, error } = await sb.auth.updateUser({ password: a });
  if (error || !data.user) { err.textContent = 'Kaydedilemedi: ' + (error?.message ?? ''); err.hidden = false; return; }
  toast('Şifre kaydedildi');
  await enter(data.user.email ?? '');
});
$('logout').addEventListener('click', async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); });

// ---------- Veri ----------
async function loadAll() {
  const [p, c] = await Promise.all([
    sb.from('places').select('*').order('name'),
    sb.from('cats').select('*').order('sort_order'),
  ]);
  if (p.error || c.error) { toast('Veri okunamadı: ' + (p.error ?? c.error)!.message, true); return; }
  places = (p.data as PlaceRow[]).map(fromRow);
  cats = (c.data as CatRow[]).map(catFromRow);
  catById = new Map(cats.map((x) => [x.id, x]));
  renderList();
  renderCats();
}

// ---------- Sekmeler ----------
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tab]')) b.addEventListener('click', () => {
  for (const o of document.querySelectorAll('[data-tab]')) o.setAttribute('aria-current', String(o === b));
  $('tabPlaces').hidden = b.dataset.tab !== 'places';
  $('tabCats').hidden = b.dataset.tab !== 'cats';
  $('tabBackup').hidden = b.dataset.tab !== 'backup';
  $('tabMembers').hidden = b.dataset.tab !== 'members';
  if (b.dataset.tab === 'members') loadMembers();
  if (b.dataset.tab === 'places') setTimeout(() => map?.resize(), 50);
});

// ---------- Mekan listesi ----------
function renderList() {
  const q = lower(F.q);
  const list = places.filter((p) =>
    (!F.grp || catById.get(p.cat)?.grp === F.grp) &&
    (!F.chef || hasChef(p)) && (!F.nochef || !hasChef(p)) &&
    (!q || lower([p.name, p.ilce, p.il, p.note].join(' ')).includes(q)));
  $('pcount').textContent = `${list.length} / ${places.length} mekan · ${places.filter(hasChef).length} mühürlü`;
  $('plist').replaceChildren(...list.map((p) => el('button', {
    type: 'button',
    class: `grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-4 py-3 text-left transition-colors hover:bg-surface ${editing?.id === p.id ? 'bg-surface' : ''}`,
    onclick: () => openEditor(p),
  },
    el('span', { class: 'min-w-0' },
      el('span', { class: 'flex items-center gap-1.5' },
        el('span', { class: 'truncate font-display text-[14.5px] font-semibold text-ink' }, p.name),
        p.photo ? el('span', { class: 'shrink-0 text-[11px] text-mute', title: 'Fotoğrafı var' }, '📷') : null),
      el('span', { class: 'mt-0.5 flex items-center gap-1.5 text-[12px] text-mute' }, dot(catById.get(p.cat)?.color ?? '#888'), [catById.get(p.cat)?.name, p.ilce].filter(Boolean).join(' · '))),
    el('span', { class: 'flex flex-col items-end gap-1 text-[12.5px]' },
      p.rating != null ? el('span', { class: 'text-mute tabular-nums' }, '★ ', fmtRating(p.rating)) : null,
      hasChef(p) ? el('span', { class: 'seal' }, fmtChef(p.chef)) : null))));
}
$('pq').addEventListener('input', (e) => { F.q = (e.target as HTMLInputElement).value; renderList(); });
$('pgrp').addEventListener('change', (e) => { F.grp = (e.target as HTMLSelectElement).value as Group | ''; renderList(); });
for (const [id, key, other] of [['pchef', 'chef', 'pnochef'], ['pnochef', 'nochef', 'pchef']] as const) {
  $(id).addEventListener('click', () => {
    F[key] = !F[key];
    if (F[key]) { F[other === 'pchef' ? 'chef' : 'nochef'] = false; $(other).setAttribute('aria-pressed', 'false'); }
    $(id).setAttribute('aria-pressed', String(F[key]));
    renderList();
  });
}
$('newBtn').addEventListener('click', () => openEditor(null));

// ---------- Düzenleme formu ----------
const blank = (): Place => ({ id: '', name: '', cat: cats[0]?.id ?? '', lat: null, lng: null, url: '', il: 'İstanbul', ilce: '', address: '', note: '', rating: null, reviews: null, gcat: '', closed: '', chef: null, chefNote: '' });

/** Google Haritalar linkinden koordinat ve CID çıkarır. Örn. ".../@41.03,28.98,15z" ya da "...!3d41.03!4d28.98" ya da "?cid=123" */
export function parseGoogleUrl(u: string): { lat?: number; lng?: number; cid?: string } {
  const out: { lat?: number; lng?: number; cid?: string } = {};
  const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ?? u.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (m) { out.lat = Number(m[1]); out.lng = Number(m[2]); }
  const c = u.match(/[?&]cid=(\d+)/);
  if (c) out.cid = c[1];
  return out;
}

const label = (text: string, input: HTMLElement, hint?: string) =>
  el('label', { class: 'grid content-start gap-1.5 text-[12.5px] font-semibold text-ink' }, text, input, hint ? el('span', { class: 'text-[11.5px] font-normal text-mute' }, hint) : null);
const input = (name: string, value: unknown, attrs: Record<string, unknown> = {}) =>
  el('input', { name, value: value ?? '', class: 'field w-full !rounded-xl', ...attrs });
const section = (title: string, ...kids: unknown[]) =>
  el('fieldset', { class: 'grid gap-4 rounded-2xl border border-line p-5' }, el('legend', { class: 'px-2 font-display text-[11px] font-bold tracking-[.14em] text-mute uppercase' }, title), ...kids);

function openEditor(p: Place | null) {
  isNew = !p;
  editing = p ? { ...p } : blank();
  const e = editing;
  $('empty').hidden = true;
  $('editor').classList.add('open');
  const f = $<HTMLFormElement>('pform');
  f.hidden = false;

  const catSel = el('select', { name: 'cat', class: 'field w-full !rounded-xl' },
    (['yemek', 'tesis', 'gezi'] as Group[]).map((g) => el('optgroup', { label: { yemek: 'Cellocation Noktaları', tesis: 'Sosyal Tesisler', gezi: 'Gezi Rotaları' }[g] },
      cats.filter((c) => c.grp === g).map((c) => el('option', { value: c.id, selected: c.id === e.cat }, c.name)))));

  const chefOut = el('output', { class: 'seal min-w-[64px] justify-center' }, e.chef != null ? fmtChef(e.chef) : '–');
  const chefRange = el('input', { type: 'range', name: 'chefRange', min: '1', max: '10', step: '0.5', value: e.chef ?? 8, class: 'w-full accent-[var(--color-accent)]', disabled: e.chef == null });
  const chefOn = el('input', { type: 'checkbox', name: 'chefOn', checked: e.chef != null, class: 'size-4 accent-[var(--color-accent)]' });
  const syncChef = () => {
    chefRange.disabled = !chefOn.checked;
    chefOut.textContent = chefOn.checked ? fmtChef(Number(chefRange.value)) : '–';
  };
  chefRange.addEventListener('input', syncChef);
  chefOn.addEventListener('change', syncChef);

  const urlIn = input('url', e.url, { type: 'url', placeholder: 'https://maps.google.com/...' });
  const latIn = input('lat', e.lat, { inputmode: 'decimal', placeholder: '41.0' });
  const lngIn = input('lng', e.lng, { inputmode: 'decimal', placeholder: '28.9' });
  urlIn.addEventListener('change', () => {
    const g = parseGoogleUrl(urlIn.value);
    if (g.lat != null && g.lng != null) { latIn.value = String(g.lat); lngIn.value = String(g.lng); placeMarker(g.lat, g.lng, true); toast('Koordinat linkten alındı'); }
  });
  for (const i of [latIn, lngIn]) i.addEventListener('change', () => { const a = Number(latIn.value), b = Number(lngIn.value); if (latIn.value && lngIn.value && isFinite(a) && isFinite(b)) placeMarker(a, b, true); });

  f.replaceChildren(
    el('div', { class: 'flex items-center gap-3' },
      el('button', { type: 'button', class: 'btn-sm lg:hidden', onclick: closeEditor }, '← Liste'),
      el('h2', { class: 'min-w-0 flex-1 truncate text-[24px]' }, isNew ? 'Yeni mekan' : e.name),
      !isNew && e.url ? el('a', { href: e.url, target: '_blank', rel: 'noopener', class: 'btn-sm max-sm:hidden' }, 'Google ↗') : null),

    section('CELLOCATION MÜHRÜ',
      el('p', { class: '-mt-1 text-[12.5px] text-mute' }, 'Bizzat denediğin yerlere verdiğin puan. Sitede rozet olarak görünür; Google puanını etkilemez.'),
      el('label', { class: 'flex items-center gap-2 text-[13.5px] font-semibold' }, chefOn, 'Bu mekanı mühürle'),
      el('div', { class: 'flex items-center gap-4' }, chefRange, chefOut),
      label('Şefin notu', input('chefNote', e.chefNote, { maxlength: 140, placeholder: 'Örn. Kuzu şiş mutlaka' }), 'Mekan kartında alıntı olarak görünür (en fazla 140 karakter).')),

    photoSection(e),

    section('Mekan',
      label('Ad', input('name', e.name, { required: true })),
      el('div', { class: 'grid gap-4 sm:grid-cols-2' },
        label('Kategori', catSel),
        label('Durum', input('closed', e.closed, { placeholder: 'Boş = açık. Örn. Kalıcı olarak kapandı' }))),
      label('Not', el('textarea', { name: 'note', rows: 2, class: 'field w-full !rounded-xl py-2.5' }, e.note ?? ''))),

    section('Konum',
      label('Google Haritalar linki', urlIn, 'Linki yapıştırınca koordinat varsa kendiliğinden alınır.'),
      el('div', { class: 'grid gap-4 sm:grid-cols-2' }, label('İl', input('il', e.il)), label('İlçe', input('ilce', e.ilce))),
      label('Adres', input('address', e.address)),
      el('div', { class: 'grid grid-cols-2 gap-4' }, label('Enlem', latIn), label('Boylam', lngIn)),
      el('div', { class: 'grid gap-1.5' },
        el('div', { id: 'pmap', class: 'h-[300px] overflow-hidden rounded-xl border border-line bg-surface' }),
        el('span', { class: 'text-[11.5px] text-mute' }, 'Haritaya tıklayarak ya da işaretçiyi sürükleyerek konumu değiştirebilirsin.'))),

    section('Google bilgileri',
      el('p', { class: '-mt-1 text-[12.5px] text-mute' }, 'İleride Google API ile kendiliğinden güncellenecek. Şimdilik elle girilebilir.'),
      el('div', { class: 'grid gap-4 sm:grid-cols-3' },
        label('Google puanı', input('rating', e.rating, { type: 'number', min: 1, max: 5, step: 0.1 })),
        label('Yorum sayısı', input('reviews', e.reviews, { type: 'number', min: 0, step: 1 })),
        label('Google türü', input('gcat', e.gcat, { placeholder: 'Örn. Dönerci' })))),

    el('div', { class: 'sticky bottom-0 -mx-5 flex items-center gap-2 border-t border-line bg-bg/95 px-5 py-4 backdrop-blur sm:-mx-8 sm:px-8' },
      el('button', { type: 'submit', class: 'btn-accent' }, isNew ? 'Mekanı ekle' : 'Kaydet'),
      el('button', { type: 'button', class: 'btn-sm', onclick: closeEditor }, 'Vazgeç'),
      !isNew ? el('button', { type: 'button', class: 'btn-sm ml-auto !border-danger/50 !text-danger', onclick: removePlace }, 'Sil') : null),
  );
  f.scrollTop = 0;
  $('editor').scrollTop = 0;
  renderList();
  initMiniMap(e);
}

// ---------- Fotoğraf ----------
/** Fotoğrafı tarayıcıda küçültür (en uzun kenar 1600 px, JPEG). Telefon fotoğrafları 5-10 MB'dan ~300 KB'a iner. */
async function shrink(file: File, max = 1600): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('küçültülemedi'))), 'image/jpeg', 0.85));
}

function photoSection(e: Place) {
  const hidden = el('input', { type: 'hidden', name: 'photo', value: e.photo ?? '' });
  const img = el('img', { alt: '', class: 'size-full object-cover' });
  const box = el('div', { class: 'relative grid aspect-[16/9] w-full max-w-[520px] place-items-center overflow-hidden rounded-xl border border-dashed border-line-2 bg-surface text-[13px] text-mute' });
  const file = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
  const pick = el('button', { type: 'button', class: 'btn-accent', onclick: () => file.click() });
  const remove = el('button', { type: 'button', class: 'btn-sm', onclick: () => { hidden.value = ''; show(); } }, 'Kaldır');
  const show = (busy = false) => {
    const u = hidden.value;
    if (busy) box.replaceChildren('Yükleniyor…');
    else if (u) { img.src = u; box.replaceChildren(img); }
    else box.replaceChildren('Henüz fotoğraf yok');
    pick.textContent = u ? 'Fotoğrafı değiştir' : 'Fotoğraf yükle';
    remove.hidden = !u || busy;
  };
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    show(true);
    try {
      const blob = await shrink(f);
      const path = `places/${(e.id || 'yeni').replace(/[^\w-]/g, '')}-${Date.now().toString(36)}.jpg`;
      const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (error) throw error;
      hidden.value = sb.storage.from('photos').getPublicUrl(path).data.publicUrl;
      toast('Fotoğraf yüklendi, Kaydet\'e basmayı unutma');
    } catch (err) {
      toast('Fotoğraf yüklenemedi: ' + ((err as Error).message ?? err), true);
    }
    show();
  });
  show();
  return section('Fotoğraf',
    el('p', { class: '-mt-1 text-[12.5px] text-mute' }, 'Mekan kartının üstünde görünür. Telefondan çektiğin fotoğrafı doğrudan seçebilirsin; site için otomatik küçültülür.'),
    box, hidden, file, el('div', { class: 'flex gap-2' }, pick, remove));
}

function closeEditor() {
  editing = null;
  $<HTMLFormElement>('pform').hidden = true;
  $('empty').hidden = false;
  $('editor').classList.remove('open');
  renderList();
}

$('pform').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!editing) return;
  const fd = new FormData(ev.target as HTMLFormElement);
  const s = (k: string) => String(fd.get(k) ?? '').trim();
  const nOrNull = (k: string) => { const v = s(k).replace(',', '.'); return v === '' || !isFinite(Number(v)) ? null : Number(v); };
  const p: Place = {
    ...editing,
    name: s('name'), cat: s('cat'), closed: s('closed'), note: s('note'),
    url: s('url'), il: s('il'), ilce: s('ilce'), address: s('address'),
    lat: nOrNull('lat'), lng: nOrNull('lng'),
    rating: nOrNull('rating'), reviews: nOrNull('reviews'), gcat: s('gcat'),
    chef: fd.get('chefOn') ? Number(fd.get('chefRange')) : null, chefNote: s('chefNote'),
    photo: s('photo'),
  };
  if (!p.name) return toast('Ad boş olamaz', true);
  if (isNew) p.id = parseGoogleUrl(p.url).cid ?? `c${Date.now().toString(36)}`;
  const { data, error } = await sb.from('places').upsert(toRow(p)).select().single();
  if (error) return toast('Kaydedilemedi: ' + error.message, true);
  const saved = fromRow(data as PlaceRow);
  const i = places.findIndex((x) => x.id === saved.id);
  if (i >= 0) places[i] = saved; else places.push(saved);
  places.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  toast(isNew ? 'Mekan eklendi' : 'Kaydedildi');
  openEditor(saved);
});

async function removePlace() {
  if (!editing || !confirm(`"${editing.name}" silinsin mi? Bu işlem geri alınamaz.`)) return;
  const { error } = await sb.from('places').delete().eq('id', editing.id);
  if (error) return toast('Silinemedi: ' + error.message, true);
  places = places.filter((x) => x.id !== editing!.id);
  toast('Silindi');
  closeEditor();
}

// ---------- Konum seçme haritası ----------
let map: MapLibre | null = null;
let marker: Marker | null = null;
const styleUrl = () => `https://tiles.openfreemap.org/styles/${document.documentElement.dataset.theme === 'light' ? 'positron' : 'dark'}`;

function placeMarker(lat: number, lng: number, fly = false) {
  if (!map) return;
  if (!marker) {
    marker = new Marker({ color: '#3d74e0', draggable: true }).setLngLat([lng, lat]).addTo(map);
    marker.on('dragend', () => { const l = marker!.getLngLat(); setCoords(l.lat, l.lng); });
  } else marker.setLngLat([lng, lat]);
  if (fly) map.easeTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 15) });
}
function setCoords(lat: number, lng: number) {
  const f = $<HTMLFormElement>('pform');
  (f.elements.namedItem('lat') as HTMLInputElement).value = lat.toFixed(7);
  (f.elements.namedItem('lng') as HTMLInputElement).value = lng.toFixed(7);
}
function initMiniMap(p: Place) {
  map?.remove();
  marker = null;
  setWorkerUrl(mapWorkerUrl);
  const has = p.lat != null && p.lng != null;
  map = new MapLibre({ container: 'pmap', style: styleUrl(), center: has ? [p.lng!, p.lat!] : [28.98, 41.03], zoom: has ? 15 : 10, attributionControl: { compact: true } });
  map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
  if (has) placeMarker(p.lat!, p.lng!);
  map.on('click', (e) => { placeMarker(e.lngLat.lat, e.lngLat.lng); setCoords(e.lngLat.lat, e.lngLat.lng); });
}

// ---------- Kategoriler ----------
function renderCats() {
  $('clist').replaceChildren(...cats.map((c) => catRow(c, false)));
}
function catRow(c: Category, fresh: boolean) {
  const name = el('input', { value: c.name, class: 'field min-w-0 flex-1 !rounded-xl', 'aria-label': 'Ad' });
  const color = el('input', { type: 'color', value: c.color, class: 'h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line-2 bg-transparent p-1', 'aria-label': 'Renk' });
  const grp = el('select', { class: 'field shrink-0 !rounded-xl', 'aria-label': 'Bölüm' },
    (['yemek', 'tesis', 'gezi'] as Group[]).map((g) => el('option', { value: g, selected: g === c.grp }, { yemek: 'Noktalar', tesis: 'Tesis', gezi: 'Gezi' }[g])));
  const id = fresh ? el('input', { value: '', placeholder: 'kimlik (örn. vegan)', class: 'field w-40 shrink-0 !rounded-xl', 'aria-label': 'Kimlik' }) : null;
  const count = places.filter((p) => p.cat === c.id).length;
  const save = el('button', {
    type: 'button', class: 'btn-sm shrink-0', onclick: async () => {
      const row: CatRow = {
        id: fresh ? lower(id!.value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : c.id,
        name: name.value.trim(), color: color.value, grp: grp.value as Group,
        sort_order: fresh ? cats.length : cats.indexOf(c),
      };
      if (!row.id || !row.name) return toast('Kimlik ve ad gerekli', true);
      const { error } = await sb.from('cats').upsert(row);
      if (error) return toast('Kaydedilemedi: ' + error.message, true);
      toast('Kategori kaydedildi');
      await loadAll();
    },
  }, fresh ? 'Ekle' : 'Kaydet');
  return el('div', { class: 'flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-3' },
    color, id, name, grp, el('span', { class: 'w-16 text-right text-[12px] text-mute tabular-nums' }, fresh ? '' : `${count} yer`), save);
}
$('catNew').addEventListener('click', () => $('clist').prepend(catRow({ id: '', name: '', color: '#7c8db5', grp: 'yemek' }, true)));

// ---------- Üyeler (Cellist ile ortak) ----------
interface MemberRow { user_id: string; name: string; login: string; is_admin: boolean; last_sign_in_at: string | null }
const MEMBER_ERRORS: Record<string, string> = {
  'yetki yok': 'Bunu sadece yönetici yapabilir.',
  'e-posta hatali': 'Kullanıcı adı ya da e-posta hatalı görünüyor.',
  'sifre hatali': 'Şifre en az 8 karakter olmalı ve çok uzun olmamalı.',
  'yonetici hesabi': 'Bu yönetici hesabı, buradan değişmez.',
  'uye yok': 'Bu üye artık yok. Sayfayı yenile.',
};
/** Üye fonksiyonları Cellist'in SQL dosyasından gelir (cellist-son.sql); yetkiyi veritabanı denetler. */
async function memberRpc<T>(name: string, args: Record<string, string> = {}): Promise<T> {
  const { data, error } = await sb.rpc(name, args);
  if (error?.code === 'PGRST202') throw new Error('Önce cellist-son.sql dosyasını Supabase\'de bir kez çalıştır.');
  if (error) throw new Error(MEMBER_ERRORS[error.message] ?? error.message);
  return data as T;
}
/** Üyeye gönderilecek bilgileri kopyalanabilir kutuda gösterir */
function shareLogin(title: string, login: string, pass: string) {
  const site = `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/`;
  $('memCardTitle').textContent = title;
  $('memCardText').textContent = `Site: ${site}\nKullanıcı adı: ${login}\nŞifre: ${pass}`;
  $('memCopy').textContent = 'Kopyala';
  $('memCard').hidden = false;
  $('memCard').scrollIntoView({ block: 'nearest' });
}
$('memCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('memCardText').textContent!); $('memCopy').textContent = 'Kopyalandı'; }
  catch { getSelection()?.selectAllChildren($('memCardText')); $('memCopy').textContent = 'Seçildi, Ctrl + C ile kopyala'; }
});

async function loadMembers() {
  if (!$<HTMLInputElement>('memPass').value) $<HTMLInputElement>('memPass').value = newPassword();
  $('myEmail').textContent = showLogin((await sb.auth.getSession()).data.session?.user.email ?? '');
  let rows: MemberRow[];
  try { rows = await memberRpc<MemberRow[]>('cl_users'); }
  catch (e) { $('memList').replaceChildren(el('p', { class: 'text-[13px] text-danger' }, (e as Error).message)); return; }
  /** Düğmeye basılınca işi yapar, hata olursa bildirir */
  const act = (label: string, run: () => Promise<void>, cls = '') => el('button', {
    type: 'button', class: `btn-sm ${cls}`, onclick: () => run().catch((e: Error) => toast('Olmadı: ' + e.message, true)),
  }, label);
  $('memList').replaceChildren(...rows.map((m) => {
    const login = showLogin(m.login);
    const seen = m.last_sign_in_at
      ? `Son giriş: ${new Date(m.last_sign_in_at).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}`
      : 'Henüz giriş yapmadı';
    return el('div', { class: 'flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3' },
      el('span', { class: 'grid size-9 shrink-0 place-items-center rounded-full bg-accent font-display text-[14px] font-bold text-white' }, m.name.slice(0, 1).toLocaleUpperCase('tr')),
      el('span', { class: 'min-w-0 flex-1 basis-[180px]' },
        el('span', { class: 'block truncate text-[14px] font-semibold text-ink' }, m.name),
        el('span', { class: 'block text-[12.5px] [overflow-wrap:anywhere] text-mute' }, `${login} · ${seen}`)),
      m.is_admin ? el('span', { class: 'text-[13px] font-semibold text-accent-ink' }, 'Yönetici') : el('span', { class: 'flex flex-wrap gap-2' },
        act('Yeni şifre ver', async () => {
          if (!confirm(`${m.name} için yeni şifre oluşturulsun mu? Eski şifresi iki sitede de çalışmaz.`)) return;
          const pass = newPassword();
          await memberRpc('cl_set_password', { p_user: m.user_id, p_password: pass });
          shareLogin(`${m.name} için yeni şifre. Bu bilgileri ona gönder:`, login, pass);
        }),
        act('Adını değiştir', async () => {
          const name = prompt('Yeni adı:', m.name)?.trim().slice(0, 40);
          if (!name || name === m.name) return;
          await memberRpc('cl_rename_member', { p_user: m.user_id, p_name: name });
          await loadMembers();
        }),
        act('Sil', async () => {
          if (!confirm(`${m.name} silinsin mi? Cellocation ve Cellist'teki listeleri ve puanları da silinir, geri gelmez.`)) return;
          await memberRpc('cl_delete_member', { p_user: m.user_id });
          $('memCard').hidden = true;
          toast(`${m.name} silindi`);
          await loadMembers();
        }, '!border-danger/50 !text-danger')));
  }));
}

// Kullanıcı adı elle değiştirilmediyse addan kendiliğinden oluşur
let loginTouched = false;
$('memLogin').addEventListener('input', (e) => { loginTouched = (e.target as HTMLInputElement).value !== ''; });
$('memName').addEventListener('input', (e) => { if (!loginTouched) $<HTMLInputElement>('memLogin').value = slug((e.target as HTMLInputElement).value); });
$('memForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const btn = form.querySelector('button')!;
  const [name, login, pass] = ['memName', 'memLogin', 'memPass'].map((id) => $<HTMLInputElement>(id).value.trim()) as [string, string, string];
  if (!login.includes('@') && slug(login).length < 3) return toast('Kullanıcı adı en az 3 harf ya da rakam olmalı', true);
  btn.disabled = true;
  try {
    const made = await memberRpc<string>('cl_create_member', { p_email: toEmail(login), p_name: name, p_password: pass });
    shareLogin(made === 'yeni' ? `${name} giriş yapabilir. Bu bilgileri ona gönder:` : `Bu hesap zaten vardı, şifresi artık bu. ${name} için bilgiler:`, showLogin(toEmail(login)), pass);
    form.reset();
    loginTouched = false;
    await loadMembers();
  } catch (err) { toast('Açılamadı: ' + (err as Error).message, true); }
  btn.disabled = false;
});

// Kendi şifreni değiştir
$('myPwForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = $<HTMLInputElement>('myPw1').value, b = $<HTMLInputElement>('myPw2').value;
  if (a !== b) return toast('İki şifre aynı değil', true);
  const { error } = await sb.auth.updateUser({ password: a });
  if (error) return toast('Değiştirilemedi: ' + error.message, true);
  ($('myPwForm') as HTMLFormElement).reset();
  toast('Şifren değiştirildi');
});

// ---------- Yedek ----------
function download(name: string, data: unknown) {
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('dlPlaces').addEventListener('click', () => download('places.json', places));
$('dlCats').addEventListener('click', () => download('cats.json', cats));

boot();
