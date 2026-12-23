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
  assert.match(controls, /buildRawBtPrintHref\(raster\) : buildRawBtPrintHref\(buildBytes\(width\)\)/);
  assert.match(controls, /Vérifiez le papier qui sort/);
  assert.match(ticket, /defaultWidthMm=\{widthMm\}/);
});

test('Pilote : les panneaux B2B et transferts sont masqués sans autorisation, avec carnet client de repli', async () => {
  const [page, dashboardPage, caisse, dashboard] = await Promise.all([
    source('app/(app)/[module]/page.tsx'), source('app/(app)/tableau-de-bord/page.tsx'),
    source('components/cash-workspace.tsx'), source('components/pilot-dashboard.tsx'),
  ]);
  assert.match(page, /if \(modulesDesactives === null\) return/);
  assert.match(page, /disabledModules=\{modulesDesactives\}/);
  assert.match(caisse, /if \(disabledModules == null\) return/);
  assert.match(caisse, /const transfertsOn = !disabledModules\?\.has\("transferts"\)/);
  assert.match(caisse, /transfertsOn && \([\s\S]*?<B2bQuickDeliveryComposer[\s\S]*?<SignedTransferSlipsPanel/);
  assert.match(dashboardPage, /if \(disabled === null\) return/);
  assert.match(dashboardPage, /transfertsEnabled=\{!disabled\.has\("transferts"\)\}/);
  assert.match(dashboard, /transfertsEnabled = false/);
  assert.match(dashboard, /const transfertsOn = transfertsEnabled/);
  assert.match(dashboard, /transfertsOn \? \([\s\S]*?<B2bWholesalerLedger[\s\S]*?\) : \([\s\S]*?<CreditsWorkspace/);
  assert.match(dashboard, /transfertsEnabled && sites && sites\.length > 0 && articles && lots && \(/);
});

test('Ticket thermique : le timbre est séparé du total TTC et le net est imprimé', async () => {
  const { buildThermalReceiptLines, buildEscPosSaleReceipt } = await import('../src/lib/suite-pro-dz.ts');
  const params = { widthMm: 80, shopName: 'Boutique', dateStr: '14/12/2026', timeStr: '12:00', lines: [], totalDa: 595, timbreFiscalDa: 6 };
  assert.ok(buildThermalReceiptLines(params).some(l => l.includes('Timbre fiscal') && l.includes('6 DA')));
  assert.ok(buildThermalReceiptLines(params).some(l => l.includes('NET A PAYER') && l.includes('601 DA')));
  assert.match(Buffer.from(buildEscPosSaleReceipt(params)).toString('ascii'), /NET A PAYER/);
});
