// places.json ve cats.json'dan supabase/seed.sql üretir.
// Çalıştırma: node scripts/make-seed.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const places = JSON.parse(readFileSync('src/data/places.json', 'utf8'));
const cats = JSON.parse(readFileSync('src/data/cats.json', 'utf8'));
const q = (v) => (v == null ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const n = (v) => (typeof v === 'number' ? String(v) : 'null');

let sql = '-- Otomatik üretildi: node scripts/make-seed.mjs\n-- Mevcut kategorileri ve mekanları veritabanına aktarır. Tekrar çalıştırmak güvenlidir (var olanı günceller).\n\n';
sql += 'insert into public.cats (id, name, color, grp, sort_order) values\n';
sql += cats.map((c, i) => `  (${q(c.id)}, ${q(c.name)}, ${q(c.color)}, ${q(c.grp)}, ${i})`).join(',\n');
sql += '\non conflict (id) do update set name = excluded.name, color = excluded.color, grp = excluded.grp, sort_order = excluded.sort_order;\n\n';
sql += 'insert into public.places (id, name, cat, lat, lng, url, il, ilce, address, note, rating, reviews, gcat, closed, chef, chef_note) values\n';
sql += places.map((p) => `  (${[q(p.id), q(p.name), q(p.cat), n(p.lat), n(p.lng), q(p.url ?? ''), q(p.il ?? ''), q(p.ilce ?? ''), q(p.address ?? ''), q(p.note ?? ''), n(p.rating), n(p.reviews), q(p.gcat ?? ''), q(p.closed ?? ''), n(p.chef), q(p.chefNote ?? '')].join(', ')})`).join(',\n');
sql += '\non conflict (id) do nothing;\n';
writeFileSync('supabase/seed.sql', sql);
console.log(`seed.sql: ${cats.length} kategori, ${places.length} mekan`);
