/** Petite transaction de démonstration : préparer les écritures avant de publier l'état UI.
 * localStorage n'est pas une base transactionnelle ; si le rollback échoue, on le dit explicitement.
 */
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function commitLocalBatch(storage: Store, writes: readonly { key: string; value: unknown }[], commit: () => boolean): void {
  const originals = writes.map(w => ({ key: w.key, value: storage.getItem(w.key) }));
  try {
    for (const write of writes) storage.setItem(write.key, JSON.stringify(write.value));
    if (!commit()) throw new Error("État local non enregistré.");
  } catch (error) {
    let restored = true;
    for (const original of originals.reverse()) {
      try { if (original.value === null) storage.removeItem(original.key); else storage.setItem(original.key, original.value); }
      catch { restored = false; }
    }
    if (!restored) throw new Error("Écriture locale interrompue, restauration incomplète. Vérifiez le stock et les fiches avant toute reprise.");
    throw error;
  }
}
