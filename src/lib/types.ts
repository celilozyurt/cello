// Veri tipleri: sitedeki her yerin ve kategorinin hangi alanlardan oluştuğunu tarif eder.
// TypeScript bu tarife bakarak, örneğin puan yerine yanlışlıkla yazı kullanırsak bizi uyarır.

/** Kategorinin hangi ana gruba girdiği */
export type Group = 'yemek' | 'tesis' | 'gezi';

export interface Category {
  id: string;
  name: string;
  /** Haritadaki nokta rengi, örn. "#c62828" */
  color: string;
  grp: Group;
}

export interface Place {
  /** Google'ın yer kimliği (CID) */
  id: string;
  name: string;
  /** Category.id */
  cat: string;
  lat: number | null;
  lng: number | null;
  url: string;
  il: string;
  ilce: string;
  address: string;
  note: string;
  /** Google puanı (1–5) */
  rating?: number | null;
  /** Google yorum sayısı */
  reviews?: number | null;
  /** Google'daki işletme türü, örn. "Dönerci" */
  gcat?: string;
  /** "Geçici olarak kapalı" gibi durum bilgisi */
  closed?: string;
  /** Cellocation (şef) puanı, 1–10. Kendi deneyimin; Google puanını etkilemez. */
  chef?: number | null;
  /** Şefin kısa notu, örn. "Kuzu şiş mutlaka" */
  chefNote?: string;
  /** Mekan fotoğrafı (panelden yüklenen, herkese açık adres) */
  photo?: string;
}

export type SortKey = 'name' | 'score' | 'rating' | 'reviews' | 'chef' | 'ilce' | 'cat' | 'mine';
