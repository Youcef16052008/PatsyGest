import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODULE_ROLES, canAccessModule, canWrite, canReadCosts, canManagePrices,
  canCreateOrEditCakeQuotes, canSellAtPos, canUseCredits,
} from '../src/lib/permissions.ts';

/*
 * P2-7 (S02-F009) : matrice RBAC complète 3 rôles × 12 modules, épinglée.
 * Le test MORD : toute modification silencieuse de MODULE_ROLES ou des
 * prédicats (ex. donner `caisse` au labo, retirer `stocks` au vendeur) casse.
 * L'autorisation SQL (RLS) reste la vérité côté base ; cette matrice épinglé
 * le filtre de surface côté application.
 */

const ROLES = ['proprietaire', 'labo', 'vendeur'];
const ATTENDU = {
  stocks:       { proprietaire: true,  labo: true,  vendeur: true  },
  achats:       { proprietaire: true,  labo: true,  vendeur: false },
  recettes:     { proprietaire: true,  labo: true,  vendeur: false },
  production:   { proprietaire: true,  labo: true,  vendeur: false },
  transferts:   { proprietaire: true,  labo: true,  vendeur: false },
  simulation:   { proprietaire: true,  labo: false, vendeur: false },
  planning:     { proprietaire: true,  labo: true,  vendeur: false },
  tracabilite:  { proprietaire: true,  labo: true,  vendeur: false },
  'cake-design':{ proprietaire: true,  labo: true,  vendeur: true  },
  qualite:      { proprietaire: true,  labo: true,  vendeur: false },
  cloture:      { proprietaire: true,  labo: false, vendeur: true  },
  caisse:       { proprietaire: true,  labo: false, vendeur: true  },
};

test('matrice 3×12 : MODULE_ROLES correspond exactement au tableau épinglé', () => {
  const modules = Object.keys(ATTENDU);
  assert.deepEqual(Object.keys(MODULE_ROLES).sort(), [...modules].sort(), 'l ensemble des modules a changé : mettez à jour la matrice ET le routage');
  for (const module_ of modules) {
    for (const role of ROLES) {
      assert.equal(
        canAccessModule(role, module_),
        ATTENDU[module_][role],
        `module=${module_} role=${role}`,
      );
    }
  }
});

test('le propriétaire passe partout, y compris sur un module inconnu (fail-closed pour les autres)', () => {
  assert.equal(canAccessModule('proprietaire', 'module-inexistant'), true);
  assert.equal(canAccessModule('vendeur', 'module-inexistant'), false, 'fail-closed : rôle inconnu/module inconnu → refus');
  assert.equal(canAccessModule('labo', ''), false);
});

test('prédicats métier : coûts/prix/devis propriétaire seul ; caisse/crédits sans le labo', () => {
  for (const role of ROLES) {
    assert.equal(canWrite(role), role !== 'vendeur');
    assert.equal(canReadCosts(role), role === 'proprietaire');
    assert.equal(canManagePrices(role), role === 'proprietaire');
    assert.equal(canCreateOrEditCakeQuotes(role), role === 'proprietaire');
    assert.equal(canSellAtPos(role), role !== 'labo');
    assert.equal(canUseCredits(role), role !== 'labo');
  }
});
