import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildRawBtPrintHref } from '../src/lib/escpos-bluetooth.ts';

const source = path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('RawBT : les octets ESC/POS sont encodés sans perte, y compris les gros tickets', () => {
  const bytes = Uint8Array.from({ length: 90_000 }, (_, i) => i % 256);
  const href = buildRawBtPrintHref(bytes);
  assert.ok(href.startsWith('rawbt:base64,'));
  assert.deepEqual(Buffer.from(href.slice('rawbt:base64,'.length), 'base64'), Buffer.from(bytes));
  assert.equal(buildRawBtPrintHref(new Uint8Array()), 'rawbt:base64,');
});

test('RawBT : la largeur du ticket est transmise et le statut ne prétend pas confirmer le papier', async () => {
  const [controls, ticket] = await Promise.all([
    source('components/thermal-print-controls.tsx'), source('components/sale-ticket.tsx'),
  ]);
  assert.match(controls, /buildRawBtPrintHref\(buildBytes\(width\)\)/);
  assert.match(controls, /Vérifiez l.application et la sortie papier/);
  assert.match(ticket, /defaultWidthMm=\{widthMm\}/);
});

test('Pilote : les panneaux B2B et transferts sont masqués sans autorisation, avec carnet client de repli', async () => {
  const [page, dashboardPage, caisse, dashboard] = await Promise.all([
    source('app/(app)/[module]/page.tsx'), source('app/(app)/tableau-de-bord/page.tsx'),
    source('components/cash-workspace.tsx'), source('components/pilot-dashboard.tsx'),
  ]);
  assert.match(page, /if \(modulesDesactives === null\) return/);
  assert.match(page, /transfertsEnabled=\{!modulesDesactives\.has\("transferts"\)\}/);
  assert.match(caisse, /transfertsEnabled && <>[\s\S]*?<B2bQuickDeliveryComposer[\s\S]*?<SignedTransferSlipsPanel/);
  assert.match(dashboardPage, /if \(disabled === null\) return/);
  assert.match(dashboardPage, /transfertsEnabled=\{!disabled\.has\("transferts"\)\}/);
  assert.match(dashboard, /transfertsEnabled = false/);
  assert.match(dashboard, /transfertsEnabled \? <B2bWholesalerLedger[\s\S]*?: <CreditsWorkspace/);
  assert.match(dashboard, /transfertsEnabled && sites && sites\.length > 0 && articles && lots && \(/);
});
