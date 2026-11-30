/**
 * Extraction de l'IP cliente pour les plafonds anti-abus.
 *
 * Constat d'audit H04-02 : `x-forwarded-for?.split(",")[0]` fait confiance à
 * l'entrée la plus à GAUCHE de l'en-tête — celle que le client peut écrire
 * lui-même. Un attaquant qui change cette valeur change la clé de comptage et
 * contourne le plafond par source.
 *
 * Règle appliquée ici : un en-tête n'est cru que si l'on sait QUI l'écrit.
 *   - Vercel (`VERCEL=1`) : la plateforme écrase `x-vercel-forwarded-for` et
 *     `x-forwarded-for` avant l'application ; l'entrée de gauche est alors la
 *     vraie IP cliente.
 *   - Auto-hébergement derrière un proxy maîtrisé : `PATISGEST_TRUST_XFF=1`
 *     autorise `x-real-ip`, `cf-connecting-ip` et `x-forwarded-for` ; on prend
 *     alors l'entrée la plus à DROITE (ajoutée par le dernier saut, donc par le
 *     proxy, pas par le client).
 *   - Sinon : aucun en-tête n'est cru. Tout le trafic tombe dans le bac
 *     commun « unknown » plutôt que dans un bac choisi par l'attaquant.
 *
 * Aucune IP n'est jamais stockée en clair : `sourceVisiteur` n'en garde qu'un
 * HMAC (revue B-008).
 */

export interface EntetesRequete {
  get(nom: string): string | null;
}

export interface OptionsConfiance {
  /** Déploiement Vercel : `x-forwarded-for` est réécrit par la plateforme. */
  vercel?: boolean;
  /** Proxy de confiance devant l'application (nginx, Traefik, Cloudflare…). */
  proxyDeConfiance?: boolean;
}

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
// IPv6 (dont forme compressée `::`) : on refuse les zones (`%eth0`) et on
// exige au moins un `:`. La validation complète RFC 4291 est faite ensuite.
const IPV6 = /^[0-9a-f:]+$/i;

/** Normalise et valide une valeur d'en-tête ; renvoie `null` si ce n'est pas une IP. */
export function ipValide(brut: string | null | undefined): string | null {
  if (typeof brut !== "string") return null;
  let valeur = brut.trim();
  if (!valeur) return null;
  // `[2001:db8::1]:443` ou `2001:db8::1:443` (proxy) → on isole l'adresse.
  if (valeur.startsWith("[")) {
    const fin = valeur.indexOf("]");
    if (fin < 0) return null;
    valeur = valeur.slice(1, fin);
  } else if (IPV4.test(valeur) === false && valeur.includes(".") && valeur.includes(":")) {
    // IPv4:port — mais pas un IPv6 (qui contient plusieurs `:`).
    const morceaux = valeur.split(":");
    if (morceaux.length === 2 && IPV4.test(morceaux[0]!)) valeur = morceaux[0]!;
  }
  if (IPV4.test(valeur)) return valeur;
  if (!IPV6.test(valeur) || !valeur.includes(":") || valeur.includes(":::")) return null;
  const compresse = valeur.includes("::");
  const groupes = valeur.split(":").filter((g) => g.length > 0);
  if (groupes.some((g) => g.length > 4)) return null;
  if (compresse ? groupes.length > 7 : groupes.length !== 8) return null;
  // Une seule compression `::` au maximum.
  if ((valeur.match(/::/g) ?? []).length > 1) return null;
  return valeur.toLowerCase();
}

/** Options de confiance effectives, déduites de l'environnement. */
export function optionsConfianceDepuisEnv(
  env: Record<string, string | undefined> = process.env,
): OptionsConfiance {
  return {
    vercel: env.VERCEL === "1",
    proxyDeConfiance: env.PATISGEST_TRUST_XFF === "1",
  };
}

function premiereIpValide(valeur: string | null): string | null {
  for (const morceau of (valeur ?? "").split(",")) {
    const ip = ipValide(morceau);
    if (ip) return ip;
  }
  return null;
}

function derniereIpValide(valeur: string | null): string | null {
  const morceaux = (valeur ?? "").split(",");
  for (let i = morceaux.length - 1; i >= 0; i -= 1) {
    const ip = ipValide(morceaux[i]);
    if (ip) return ip;
  }
  return null;
}

/**
 * IP cliente de confiance, ou `"unknown"` si aucun en-tête n'est fiable.
 * Jamais de valeur arbitraire : la chaîne renvoyée est toujours une IP valide.
 */
export function extraireIpCliente(
  enTetes: EntetesRequete,
  options: OptionsConfiance = optionsConfianceDepuisEnv(),
): string {
  if (options.vercel) {
    const vercel = premiereIpValide(enTetes.get("x-vercel-forwarded-for"));
    if (vercel) return vercel;
    const xff = premiereIpValide(enTetes.get("x-forwarded-for"));
    if (xff) return xff;
  }
  if (options.proxyDeConfiance) {
    const reelle = ipValide(enTetes.get("x-real-ip"));
    if (reelle) return reelle;
    const cloudflare = ipValide(enTetes.get("cf-connecting-ip"));
    if (cloudflare) return cloudflare;
    const dernier = derniereIpValide(enTetes.get("x-forwarded-for"));
    if (dernier) return dernier;
  }
  return "unknown";
}
