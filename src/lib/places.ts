// Yerlerle ilgili hesaplamalar: ağırlıklı puan, filtreleme, sıralama ve sayı biçimlendirme.
// Bu dosya ekrana bir şey çizmez; sadece "veriyi hazırlar". Böylece hem harita hem liste aynı kuralları kullanır.
import type { Category, Group, Place, SortKey } from './types';

/** Ağırlıklı puan için ayarlar: M kadar "sanal yorum" ekleyip puanı genel ortalama C'ye çekiyoruz. */
const M = 300;
const C = 4.3;

export const hasChef = (p: Place): p is Place & { chef: number } => typeof p.chef === 'number';

export const hasRating = (p: Place): p is Place & { rating: number } => typeof p.rating === 'number';

/**
 * Ağırlıklı (Bayes) puan. Az yorumlu yerin puanı ortalamaya yaklaşır, çok yorumlu yerin puanı kendi puanına yakın kalır.
 * Örnek: 100 yorumla 5,0 → ~4,5 · 5.000 yorumla 4,7 → ~4,68
 */
export function weightedScore(p: Place): number {
  if (!hasRating(p)) return -1;
  const v = p.reviews ?? 0;
  return (v / (v + M)) * p.rating + (M / (v + M)) * C;
}

export interface Filters {
  grp: Group | 'hepsi';
  cats: Set<string>;
  il: string;
  /** Seçili ilçe (sadece şehir seçiliyken) */
  ilce: string;
  q: string;
  /** Sadece şefin puan verdiği yerler */
  chefOnly: boolean;
}

const lower = (s: unknown) => String(s ?? '').toLocaleLowerCase('tr');

export function filterPlaces(all: Place[], f: Filters, catById: Map<string, Category>): Place[] {
  const q = lower(f.q);
  return all.filter((p) => {
    const grp = catById.get(p.cat)?.grp ?? 'yemek';
    if (f.grp !== 'hepsi' && grp !== f.grp) return false;
    if (f.cats.size && !f.cats.has(p.cat)) return false;
    if (f.il && p.il !== f.il) return false;
    if (f.ilce && p.ilce !== f.ilce) return false;
    if (f.chefOnly && !hasChef(p)) return false;
    if (q && !lower([p.name, p.ilce, p.il, p.note, p.address, p.gcat, p.chefNote].join(' ')).includes(q)) return false;
    return true;
  });
}

/** Her sıralama türünün varsayılan yönü: puanlar büyükten küçüğe, adlar A'dan Z'ye. */
export const defaultDir = (k: SortKey): 1 | -1 => (['score', 'rating', 'reviews', 'chef', 'mine'].includes(k) ? -1 : 1);

/** mine: üyenin verdiği puanı bulan fonksiyon ("Puanım" sıralaması için) */
export function sortPlaces(list: Place[], key: SortKey, dir: 1 | -1, catById: Map<string, Category>, mine: (p: Place) => number = () => 0): Place[] {
  const tr = (a?: string, b?: string) => String(a ?? '').localeCompare(String(b ?? ''), 'tr');
  const cmp: Record<SortKey, (a: Place, b: Place) => number> = {
    name: (a, b) => tr(a.name, b.name),
    score: (a, b) => weightedScore(a) - weightedScore(b),
    rating: (a, b) => (a.rating ?? -1) - (b.rating ?? -1) || (a.reviews ?? 0) - (b.reviews ?? 0),
    reviews: (a, b) => (a.reviews ?? -1) - (b.reviews ?? -1),
    chef: (a, b) => (a.chef ?? -1) - (b.chef ?? -1) || weightedScore(a) - weightedScore(b),
    ilce: (a, b) => tr(a.il + a.ilce, b.il + b.ilce),
    mine: (a, b) => mine(a) - mine(b),
    cat: (a, b) => tr(catById.get(a.cat)?.name, catById.get(b.cat)?.name) || weightedScore(b) - weightedScore(a),
  };
  return [...list].sort((a, b) => dir * cmp[key](a, b) || tr(a.name, b.name));
}

/** 4.6 → "4,6" */
export const fmtRating = (n?: number | null) =>
  typeof n === 'number' ? n.toLocaleString('tr', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–';

/** 8.5 → "8,5" (şef puanı) */
export const fmtChef = (n?: number | null) =>
  typeof n === 'number' ? n.toLocaleString('tr', { maximumFractionDigits: 1 }) : '–';

/** 12345 → "12.345" */
export const fmtCount = (n?: number | null) => (typeof n === 'number' ? n.toLocaleString('tr') : '–');

/** Sadece https ile başlayan linklere izin ver (güvenlik). */
export const safeUrl = (u?: string) => (u && u.startsWith('https://') ? u : null);
