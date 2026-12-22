import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_MONTHLY_PRICE_DA,
  DEFAULT_STORAGE_CONFIG,
  monthlyPriceForMode,
  shouldRunDailyBackup,
  usesLocalDailyBackup,
} from '../src/lib/storage-mode.ts';

test('storage-mode : tarifs 0 DA en manuel PC et 1000 DA/mois en cloud ou hybride', () => {
  assert.equal(CLOUD_MONTHLY_PRICE_DA, 1000);
  assert.equal(monthlyPriceForMode('local'), 0);
  assert.equal(monthlyPriceForMode('cloud'), 1000);
  assert.equal(monthlyPriceForMode('hybrid'), 1000);
});

test('storage-mode : sauvegarde automatique quotidienne en mode manuel PC et hybride uniquement', () => {
  assert.equal(usesLocalDailyBackup('local'), true);
  assert.equal(usesLocalDailyBackup('hybrid'), true);
  assert.equal(usesLocalDailyBackup('cloud'), false);

  assert.equal(shouldRunDailyBackup(DEFAULT_STORAGE_CONFIG, '2026-11-28'), true);
  assert.equal(
    shouldRunDailyBackup({ ...DEFAULT_STORAGE_CONFIG, lastAutoBackupDate: '2026-11-28' }, '2026-11-28'),
    false,
  );
  assert.equal(
    shouldRunDailyBackup({ ...DEFAULT_STORAGE_CONFIG, lastAutoBackupDate: '2026-11-28' }, '2026-11-29'),
    true,
  );
  assert.equal(
    shouldRunDailyBackup({ ...DEFAULT_STORAGE_CONFIG, mode: 'cloud' }, '2026-11-28'),
    false,
  );
});
