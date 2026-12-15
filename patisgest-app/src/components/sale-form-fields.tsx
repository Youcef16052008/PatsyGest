"use client";

/** Champs cachés du formulaire de vente : nommés, isolés du composant caisse. */
export type SaleHiddenField = { name: string; value: string };

export function SaleHiddenFields({ fields }: { fields: readonly SaleHiddenField[] }) {
  return (
    <>
      {fields.map((field) => (
        <input key={field.name} type="hidden" name={field.name} value={field.value} />
      ))}
    </>
  );
}

/** Poids libre en grammes, utilisé par l'aperçu pondéral d'un article. */
export function SaleWeightInput({
  value,
  onChange,
  ariaLabel,
  placeholder = "650",
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
}) {
  return (
    <input
      type="number"
      min={10}
      max={50000}
      step={10}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="pg-input py-1 text-xs w-24 tabular-nums"
      aria-label={ariaLabel}
      placeholder={placeholder}
    />
  );
}
