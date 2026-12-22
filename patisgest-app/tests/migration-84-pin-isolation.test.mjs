import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

const C='84848484-8484-4484-8484-848484840001', A='84848484-8484-4484-8484-848484840201';
let db;
before(async()=>{ db=(await creerChaineActive()).db; await db.query(`insert into public.clients(id,nom) values($1,'Test')`,[C]); await db.query(`insert into auth.users(id,email) values($1,'owner@test')`,[A]); await db.query(`insert into public.utilisateurs(auth_user_id,client_id,nom,email,role) values($1,$2,'Owner','owner@test','proprietaire')`,[A,C]); });
after(async()=>{ if(db) await db.close(); });

test('migration 84 : refuse un saut depuis un schéma antérieur à 83 sans effet partiel',async()=>{
 const sql=await readFile(new URL('../supabase/84-verrouillage-pilote-pin-flow-export.sql',import.meta.url),'utf8');
 await db.query(`update public.app_schema_version set version=82 where id=1`);
 await assert.rejects(()=>db.exec(sql),/schema 83 requis/i);
 await db.exec(`rollback`);
 assert.equal(Number((await db.query(`select version from public.app_schema_version where id=1`)).rows[0].version),82);
 await db.query(`update public.app_schema_version set version=84 where id=1`);
});

test('migration 84 : bcrypt, tentatives persistantes, lockout et statut PIN privé',async()=>{
 await db.query(`select set_config('test.uid',$1,false)`,[A]); await db.query(`set role authenticated`);
 try { const configured=await db.query(`select public.configurer_securite_caisse('7419'::text,null::numeric,null::numeric,null::numeric,null::boolean,321::numeric) as result`); assert.equal(configured.rows[0].result.pin_configure,true); assert.equal(Number(configured.rows[0].result.plafond_credit_vendeur_da),321); }
 finally { await db.query(`reset role`); await db.query(`select set_config('test.uid','',false)`); }
 const hash=await db.query(`select pin_patron_hash from public.caisse_secrets where client_id=$1`,[C]); assert.match(hash.rows[0].pin_patron_hash,/^\$2[aby]\$10\$/);
 assert.equal((await db.query(`select pin_patron_hash from public.clients where id=$1`,[C])).rows[0].pin_patron_hash,null);
 await db.query(`select set_config('test.uid',$1,false)`,[A]); await db.query(`set role authenticated`);
 try {
 for(let i=0;i<5;i++) assert.equal((await db.query(`select public.patisgest_verifier_pin_patron($1,'0000') as ok`,[C])).rows[0].ok,false);
 assert.equal((await db.query(`select public.patisgest_verifier_pin_patron($1,'7419') as ok`,[C])).rows[0].ok,false);
 } finally { await db.query(`reset role`); await db.query(`select set_config('test.uid','',false)`); }
 const locked=await db.query(`select pin_tentatives_echec,(pin_verrouille_jusqua>now()+interval '14 minutes') as active from public.caisse_secrets where client_id=$1`,[C]);
 assert.equal(locked.rows[0].pin_tentatives_echec,5); assert.equal(locked.rows[0].active,true);
 await db.query(`set role anon`); try { await assert.rejects(()=>db.query(`select * from public.caisse_secrets`),/permission denied/i); } finally { await db.query(`reset role`); }
});
