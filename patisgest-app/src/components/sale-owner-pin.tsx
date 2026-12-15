"use client";

export default function SaleOwnerPin() {
  return (
    <label className="pg-field">
      Code PIN du patron (si demandé)
      <input className="pg-input" type="password" name="ownerPin" minLength={4} maxLength={32} autoComplete="off" placeholder="Déblocage exceptionnel" />
      <small className="pg-help">Le code n’est jamais conservé sur cet appareil. Une vente avec code doit être confirmée en ligne.</small>
    </label>
  );
}
