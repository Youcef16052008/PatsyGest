/** Le cockpit regroupe des données de plusieurs modules : aucun résultat partiel. */
const MODULES_ASSISTANT = ["caisse", "cloture", "stocks", "recettes", "simulation", "cake-design"] as const;
export function assistantModulesAutorises(disabled: Set<string> | null): boolean {
  return disabled !== null && MODULES_ASSISTANT.every(module => !disabled.has(module));
}
