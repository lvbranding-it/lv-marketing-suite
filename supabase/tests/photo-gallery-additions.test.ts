import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
let db: PGlite;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create type photo_status as enum ('not_selected','selected','editing','ready','ready_for_download');
    create table photo_sessions(id uuid primary key, org_id uuid, share_token uuid, status text default 'active',
      finalized_at timestamptz, current_round int default 3, photo_limit int default 6,
      extra_photo_price numeric default 40, charge_every_photo boolean default false,
      wave_invoice_id text default 'original-invoice');
    create table session_photos(id uuid primary key, session_id uuid references photo_sessions(id),
      status photo_status default 'not_selected', selection_round int default 1, updated_at timestamptz);
    create function is_org_member(uuid) returns boolean language sql as $$ select false $$;
    grant usage on schema public to anon, authenticated;
    grant select on photo_sessions to authenticated;
  `);
  await db.exec(readFileSync(new URL('../migrations/20261217010646_photo_gallery_additions.sql', import.meta.url), 'utf8'));
});
afterAll(async () => db.close());
beforeEach(async () => {
  await db.exec('reset role; truncate photo_sessions cascade;');
  await db.query('insert into photo_sessions(id,org_id,share_token) values($1,$2,$3)', [id(1),id(2),id(3)]);
  for (let i=10;i<18;i++) await db.query('insert into session_photos(id,session_id,status) values($1,$2,$3)',[id(i),id(1),i<15?'selected':'not_selected']);
});
async function select(n: number, selected=true, token=id(3)) {
  await db.exec('set role anon');
  return db.query('select set_client_photo_selection($1,$2,$3)',[token,id(n),selected]);
}
it('allows earlier-round picks and brings them into the current round', async () => {
  await select(15);
  await db.exec('reset role');
  expect((await db.query('select status,selection_round from session_photos where id=$1',[id(15)])).rows[0]).toEqual({status:'selected',selection_round:3});
});
it('records only marginal extras after finalization, preserving invoice and confirmed state', async () => {
  await db.exec("update photo_sessions set finalized_at = '2026-12-16T12:00:00Z'");
  await select(15); await select(16); await select(16);
  await db.exec('reset role');
  expect((await db.query('select amount::text from photo_selection_additions order by photo_id')).rows).toEqual([{amount:'0.00'},{amount:'40.00'}]);
  const session = (await db.query('select finalized_at is not null as finalized, wave_invoice_id from photo_sessions')).rows[0];
  expect(session).toEqual({finalized:true,wave_invoice_id:'original-invoice'});
});
it('counts processed photos toward the package and blocks their removal', async () => {
  await db.exec("update photo_sessions set finalized_at=now(); update session_photos set status='editing' where status='selected';");
  await select(15); await select(16);
  await expect(select(10,false)).rejects.toThrow(/Confirmed photos cannot be removed/);
  await db.exec('reset role');
  expect((await db.query('select sum(amount)::text as total from photo_selection_additions')).rows[0]).toEqual({total:'40.00'});
});
it('rejects wrong tokens, foreign photos and archived sessions', async () => {
  await expect(select(15,true,id(9))).rejects.toThrow(/unavailable/);
  await expect(select(99)).rejects.toThrow(/unavailable/);
  await db.exec("reset role; update photo_sessions set status='archived';");
  await expect(select(15)).rejects.toThrow(/unavailable/);
});
it('charges every added photo in pay-per-photo sessions', async () => {
  await db.exec('update photo_sessions set finalized_at=now(),charge_every_photo=true');
  await select(15);
  await db.exec('reset role');
  expect((await db.query('select amount::text from photo_selection_additions')).rows[0]).toEqual({amount:'40.00'});
});
it('does not expose additions to anonymous clients or unrelated members', async () => {
  await db.exec('update photo_sessions set finalized_at=now()'); await select(15);
  await expect(db.query('select * from photo_selection_additions')).rejects.toThrow(/permission denied/);
  await db.exec('reset role; set role authenticated');
  expect((await db.query('select * from photo_selection_additions')).rows).toHaveLength(0);
});

it('can rerun the migration without losing existing additions or permissions', async () => {
  await db.exec('update photo_sessions set finalized_at=now()');
  await select(15); await select(16);
  await db.exec('reset role');
  const before = (await db.query('select * from photo_selection_additions order by photo_id')).rows;
  const migration = readFileSync(new URL('../migrations/20261217010646_photo_gallery_additions.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  expect((await db.query('select * from photo_selection_additions order by photo_id')).rows).toEqual(before);
  await select(17);
  await db.exec('reset role');
  expect((await db.query('select sum(amount)::text as total from photo_selection_additions')).rows[0]).toEqual({ total: '80.00' });
  await db.exec('set role anon');
  await expect(db.query('select * from photo_selection_additions')).rejects.toThrow(/permission denied/);
});
