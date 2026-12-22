/**
 * Affichage des montants en interface arabe (RTL).
 *
 * En arabe, une somme comme « 1 250,00 دج » se coupe à l’envers quand elle est
 * écrite dans une phrase RTL : le « 1 » part à droite, la devise au milieu.
 * `MoneyText` isole la somme et la garde de gauche à droite (`dir="ltr"` +
 * `unicode-bidi: isolate`), ce qui la rend lisible d’un coup d’œil.
 *
 * Composant volontairement sans état : utilisable côté serveur comme côté client.
 */
export function MoneyText({ value, className = "" }: { value: string | number; className?: string }) {
  return (
    <span dir="ltr" className={`pg-money tabular-nums inline-block ${className}`} style={{ unicodeBidi: "isolate" }}>
      {value}
    </span>
  );
}

export default MoneyText;
