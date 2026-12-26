// Veritabanı ile sitenin veri biçimi arasındaki çeviri ve herkese açık okuma.
// Site sadece okuduğu için ağır Supabase kütüphanesini yüklemiyor; doğrudan REST adresine soruyor.
import { SUPABASE_KEY, SUPABASE_URL, hasDb } from './config';
import type { Category, Place } from './types';

/** Veritabanındaki satır (sütun adları snake_case) */
export interface PlaceRow {
  id: string; name: string; cat: string; lat: number | null; lng: number | null;
  url: string; il: string; ilce: string; address: string; note: string;
  rating: number | null; reviews: number | null; gcat: string; closed: string;
  chef: number | null; chef_note: string; photo?: string; updated_at?: string;
}
export interface CatRow { id: string; name: string; color: string; grp: Category['grp']; sort_order: number }

const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

export const fromRow = (r: PlaceRow): Place => ({
  id: r.id, name: r.name, cat: r.cat, lat: num(r.lat), lng: num(r.lng), url: r.url ?? '',
  il: r.il ?? '', ilce: r.ilce ?? '', address: r.address ?? '', note: r.note ?? '',
  rating: num(r.rating), reviews: num(r.reviews), gcat: r.gcat ?? '', closed: r.closed ?? '',
  chef: num(r.chef), chefNote: r.chef_note ?? '', photo: r.photo ?? '',
});
export const toRow = (p: Place): PlaceRow => ({
  id: p.id, name: p.name.trim(), cat: p.cat, lat: p.lat, lng: p.lng, url: p.url ?? '',
  il: p.il ?? '', ilce: p.ilce ?? '', address: p.address ?? '', note: p.note ?? '',
  rating: p.rating ?? null, reviews: p.reviews ?? null, gcat: p.gcat ?? '', closed: p.closed ?? '',
  chef: p.chef ?? null, chef_note: p.chefNote ?? '', photo: p.photo ?? '',
});
export const catFromRow = (r: CatRow): Category => ({ id: r.id, name: r.name, color: r.color, grp: r.grp });

/** Sitenin güncel verisini veritabanından okur. Bağlantı yoksa ya da hata olursa null döner (site dosyadaki veriyle devam eder). */
export async function loadPublicData(): Promise<{ places: Place[]; cats: Category[] } | null> {
  if (!hasDb()) return null;
  const get = async <T>(path: string): Promise<T> => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json() as Promise<T>;
  };
  try {
    const [p, c] = await Promise.all([get<PlaceRow[]>('places?select=*'), get<CatRow[]>('cats?select=*&order=sort_order')]);
    if (!p.length || !c.length) return null;
    return { places: p.map(fromRow), cats: c.map(catFromRow) };
  } catch (e) {
    console.warn('Veritabanına ulaşılamadı, dosyadaki veri kullanılıyor.', e);
    return null;
  }
}
