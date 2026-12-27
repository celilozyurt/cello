// Üyelik: Cellist ile ortak. İki site aynı Supabase projesini ve aynı üye listesini (cl_members) kullanır;
// kullanıcı adı ve şifre ikisinde de aynıdır. Yönetici ise public.admins tablosundaki tek kişidir.
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from './config';

/* ---------- Kullanıcı adı ---------- */
// Supabase hesabı e-posta ister. Kullanıcı adı, gerçek olmayan bir adrese çevrilir. Cellist'tekiyle aynı olmalı.
const DOMAIN = '@cellist.invalid';
const TR: Record<string, string> = { ı: 'i', ğ: 'g', ü: 'u', ş: 's', ö: 'o', ç: 'c' };
/** "Hilal Öz" → "hilaloz" */
export const slug = (s: string) => s.toLocaleLowerCase('tr').replace(/[ığüşöç]/g, (c) => TR[c]!)
  .normalize('NFD').replace(/[^a-z0-9._-]/g, '').slice(0, 30);
export const toEmail = (login: string) => (login.includes('@') ? login.trim().toLowerCase() : slug(login) + DOMAIN);
export const showLogin = (email: string) => (email.endsWith(DOMAIN) ? email.slice(0, -DOMAIN.length) : email);

const pick = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0]! % s.length]!;
/** Söylemesi kolay hazır şifre, örn. "lumika-4827" */
export function newPassword(): string {
  let s = '';
  for (let i = 0; i < 3; i++) s += pick('bdfgklmnprstvyz') + pick('aeiou');
  s += '-';
  for (let i = 0; i < 4; i++) s += pick('0123456789');
  return s;
}

/* ---------- Oturum ---------- */
export interface Account { userId: string; name: string; login: string; isAdmin: boolean }
/** Üyenin bir mekanla ilgili kaydı */
export interface Entry { fav: boolean; rating: number | null }

let client: Promise<SupabaseClient> | undefined;
/** Supabase kütüphanesi sadece gerektiğinde yüklenir; üye olmayan ziyaretçi indirmez. */
const db = () => (client ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_KEY)));

/** Bu tarayıcıda kayıtlı oturumun e-postası (sunucuya sormadan). Yoksa boş. */
export function storedEmail(): string {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    return (key && JSON.parse(localStorage.getItem(key) ?? '{}')?.user?.email) || '';
  } catch { return ''; }
}

async function loadAccount(userId: string, email: string): Promise<Account | null> {
  const sb = await db();
  const [m, a] = await Promise.all([
    sb.from('cl_members').select('name').eq('user_id', userId).maybeSingle(),
    sb.from('admins').select('user_id').eq('user_id', userId).maybeSingle(),
  ]);
  if (m.error || a.error) throw new Error((m.error ?? a.error)!.message);
  if (!m.data && !a.data) return null;
  const login = showLogin(email);
  return { userId, name: m.data?.name ?? login, login, isAdmin: Boolean(a.data) };
}

export async function currentAccount(): Promise<Account | null> {
  if (!storedEmail()) return null;
  const { data } = await (await db()).auth.getSession();
  return data.session ? loadAccount(data.session.user.id, data.session.user.email ?? '') : null;
}

export async function signIn(login: string, password: string): Promise<Account> {
  const sb = await db();
  const { data, error } = await sb.auth.signInWithPassword({ email: toEmail(login), password });
  if (error) throw new Error(error.code === 'invalid_credentials' ? 'Kullanıcı adı ya da şifre hatalı.' : `Giriş yapılamadı: ${error.message}`);
  const acct = await loadAccount(data.user.id, data.user.email ?? '');
  if (acct) return acct;
  await signOut();
  throw new Error('Bu hesap üye değil. Site sahibinden seni eklemesini iste.');
}
/** Sadece bu tarayıcıdan çıkar; kişinin başka cihazlardaki oturumu açık kalır. */
export const signOut = async () => { await (await db()).auth.signOut({ scope: 'local' }); };

/* ---------- Listelerim ---------- */
export async function loadEntries(userId: string): Promise<Map<string, Entry>> {
  const sb = await db();
  const out = new Map<string, Entry>();
  // Supabase bir seferde en çok 1000 satır verir
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('place_entries').select('place_id, fav, rating').eq('user_id', userId).order('place_id').range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data) out.set(r.place_id, { fav: r.fav, rating: r.rating });
    if (data.length < 1000) return out;
  }
}

/** Kaydı yazar; next null ise listeden çıkarır. */
export async function saveEntry(userId: string, placeId: string, next: Entry | null): Promise<void> {
  const sb = await db();
  const { error } = next
    ? await sb.from('place_entries').upsert({ user_id: userId, place_id: placeId, ...next })
    : await sb.from('place_entries').delete().eq('user_id', userId).eq('place_id', placeId);
  if (error) throw new Error(error.message);
}
