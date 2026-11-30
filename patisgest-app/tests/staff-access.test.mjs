import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCHEDULE,
  buildOwnerApprovalSmsUrl,
  buildOwnerApprovalWhatsAppUrl,
  evaluateStaffAccess,
  isWithinSchedule,
} from '../src/lib/staff-access.ts';

const baseAccount = {
  id: 'staff-1',
  nom: 'Karim Vendeur',
  email: 'karim@boutique.dz',
  role: 'vendeur',
  boutiqueId: 'b-1',
  boutiqueNom: 'Boutique Alger Centre',
  schedule: { enabled: true, startTime: '08:00', endTime: '19:00' },
  firstLoginApproved: true,
  active: true,
  createdAt: '2026-11-28T07:00:00Z',
  tempAccessUntil: null,
};

test('staff-access : bloque la première connexion tant que le propriétaire ne valide pas', () => {
  const pending = { ...baseAccount, firstLoginApproved: false };
  const decision = evaluateStaffAccess(pending, new Date('2026-11-28T10:00:00+01:00'));
  assert.equal(decision.allowed, false);
  if (!decision.allowed) assert.equal(decision.reason, 'first_login');
});

test('staff-access : autorise dans la plage 08:00-19:00 et bloque à minuit (00:15)', () => {
  const morning = new Date('2026-11-28T10:30:00+01:00');
  const midnight = new Date('2026-11-28T00:15:00+01:00');

  assert.equal(isWithinSchedule(baseAccount.schedule, morning, 'Africa/Algiers'), true);
  assert.equal(evaluateStaffAccess(baseAccount, morning, 'Africa/Algiers').allowed, true);

  assert.equal(isWithinSchedule(baseAccount.schedule, midnight, 'Africa/Algiers'), false);
  const nightDecision = evaluateStaffAccess(baseAccount, midnight, 'Africa/Algiers');
  assert.equal(nightDecision.allowed, false);
  if (!nightDecision.allowed) assert.equal(nightDecision.reason, 'off_hours');
});

test('staff-access : autorise hors horaires si le propriétaire a accordé un accès temporaire', () => {
  const midnight = new Date('2026-11-28T00:15:00+01:00');
  const approvedNight = {
    ...baseAccount,
    tempAccessUntil: '2026-11-28T02:15:00+01:00',
  };
  assert.equal(evaluateStaffAccess(approvedNight, midnight, 'Africa/Algiers').allowed, true);
});

test('staff-access : génère les liens WhatsApp et SMS pour prévenir le propriétaire', () => {
  const wa = buildOwnerApprovalWhatsAppUrl({
    ownerPhone: '0550 12 34 56',
    staffNom: 'Karim Vendeur',
    role: 'vendeur',
    boutiqueNom: 'Boutique Alger Centre',
    reason: 'off_hours',
    timeStr: '00:15',
  });
  assert.ok(wa && wa.startsWith('https://wa.me/213550123456?text='));

  const sms = buildOwnerApprovalSmsUrl({
    ownerPhone: '0550123456',
    staffNom: 'Karim Vendeur',
    role: 'vendeur',
    boutiqueNom: 'Boutique Alger Centre',
    reason: 'first_login',
    timeStr: '09:00',
  });
  assert.ok(sms && sms.startsWith('sms:0550123456?body='));
});

test('staff-access : un membre créé sans réglage d’horaires n’est pas enfermé dans 08:00–19:00', () => {
  // Avant : le défaut était `enabled: true, 08:00–19:00`. Un vendeur du soir
  // était refusé sans que le propriétaire ait rien demandé.
  const nouveau = { ...baseAccount, schedule: DEFAULT_SCHEDULE };
  const troisHeures = evaluateStaffAccess(nouveau, new Date('2026-11-28T03:00:00+01:00'));
  assert.equal(troisHeures.allowed, true);
  const vingtDeuxHeures = evaluateStaffAccess(nouveau, new Date('2026-11-28T22:00:00+01:00'));
  assert.equal(vingtDeuxHeures.allowed, true);

  // La restriction reste disponible : dès que le propriétaire l'active, elle
  // s'applique sans qu'on ait touché au code.
  const restreint = { ...baseAccount, schedule: { ...DEFAULT_SCHEDULE, enabled: true } };
  const horsPlage = evaluateStaffAccess(restreint, new Date('2026-11-28T22:00:00+01:00'));
  assert.equal(horsPlage.allowed, false);
  if (!horsPlage.allowed) assert.equal(horsPlage.reason, 'off_hours');
});
