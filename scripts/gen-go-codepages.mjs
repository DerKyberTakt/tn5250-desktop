// Writes internal/hostserver/codepage/tables.bin from the generated TypeScript tables, so the
// host server clients (SQL, remote command) decode host text with the same tables as the terminal.
//   node scripts/gen-go-codepages.mjs
// Layout, big-endian: "TNCP1"; u16 count; per single-byte page: u16 CCSID, 256 x u16;
// u16 count; per mixed page: u16 CCSID, 256 x u16 (single-byte part), u16 lead count, per lead:
// u16 lead byte, 191 x u16 (trail X'40'-X'FE', U+FFFF = none); u16 count, per character beyond
// U+FFFF: u16 key (lead*256+trail), u32 code point.
import fs from 'node:fs';
import { CODEPAGE_TABLES } from '../src/engine/codepages.generated.ts';
import { TIER1_TABLES } from '../src/engine/codepages.tier1.generated.ts';

const MIXED = [930, 939, 1399, 933, 1364, 935, 1388, 937, 1371];
const bytes = [];
const u16 = (n) => bytes.push((n >> 8) & 0xff, n & 0xff);
const u32 = (n) => bytes.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
const units = (s, n, what) => {
  if (s.length !== n) throw new Error(`${what}: ${s.length} units, expected ${n}`);
  for (let i = 0; i < n; i++) u16(s.charCodeAt(i));
};

for (const c of 'TNCP1') bytes.push(c.charCodeAt(0));
const single = { ...TIER1_TABLES, ...CODEPAGE_TABLES };
const ids = Object.keys(single).map(Number).sort((a, b) => a - b);
u16(ids.length);
for (const id of ids) {
  u16(id);
  units(single[id], 256, `page ${id}`);
}
u16(MIXED.length);
for (const id of MIXED) {
  const t = await import(`../src/engine/dbcs/cp${id}.generated.ts`);
  u16(id);
  units(t.sb, 256, `page ${id} single-byte part`);
  const leads = Object.keys(t.db).map(Number).sort((a, b) => a - b);
  u16(leads.length);
  for (const lead of leads) {
    u16(lead);
    units(t.db[lead], 191, `page ${id} lead ${lead}`);
  }
  const keys = Object.keys(t.dbx).map(Number).sort((a, b) => a - b);
  u16(keys.length);
  for (const k of keys) {
    u16(k);
    u32(t.dbx[k]);
  }
}
fs.writeFileSync('internal/hostserver/codepage/tables.bin', Buffer.from(bytes));
console.log(`wrote internal/hostserver/codepage/tables.bin: ${ids.length} single-byte pages (${ids.join(' ')}), ${MIXED.length} mixed pages, ${bytes.length} bytes`);
