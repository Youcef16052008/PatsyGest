import { logIgnoredError } from "../../../lib/safe-error.ts";
import { cookies } from "next/headers";
import { getRealSessionContext, PILOT_ACCOUNTS, requireSession, ROLE_LABELS } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import OwnerAccountSwitcher, { type ShopAccountItem } from "@/components/owner-account-switcher";
import BoutiqueStaffManager from "@/components/boutique-staff-manager";
import StorageModeSettings from "@/components/storage-mode-settings";
import { jourLocal } from "@/lib/workspace-data";
import ModulesSettings, { type ModulesCompte } from "@/components/modules-settings";
import SitesSettings, { type SiteCompte } from "@/components/sites-settings";
import { type EquipeDonnees } from "@/components/equipe-settings";
import EtablissementForm from "@/components/etablissement-form";
import TelephoneAlerteForm from "@/components/telephone-alerte-form";
import SauvegardePanel from "@/components/sauvegarde-panel";
import { lireStatutEssaiServeur } from "@/lib/trial-server";
import { paiementActif } from "@/lib/licence-mode";
import { AppearanceSettings } from "@/components/appearance";
import { LanguageSelector } from "@/components/locale-provider";
import { ShopTradeProfileCard } from "@/components/shop-profile-provider";
import AdvancedModeToggle from "@/components/advanced-mode-toggle";
import { ADVANCED_MODE_COOKIE, readAdvancedMode } from "@/lib/appearance";
import { Disclosure, PageIntro } from "@/components/workspace-ui";
import VitrineForm, { type RecetteVitrine, type SiteVitrine } from "@/components/vitrine-form";
import JournalAuditPanel from "@/components/journal-audit-panel";
import DonneesPersonnellesPanel from "@/components/donnees-personnelles-panel";
import ConformiteFiscalePanel from "@/components/conformite-fiscale-panel";
import { canReadAudit } from "@/lib/permissions";
import type { LigneAudit } from "@/lib/journal-audit";
import type { Etablissement } from "@/lib/etablissement";
import { equipeExperimentaleActive } from "@/lib/equipe-experimental";
import { DOMAINE_SERVICE_PAR_DEFAUT } from "@/lib/domaines";
import TeamManagementPanel from "@/components/team-management-panel";
import type { StaffAccountSummary } from "@/lib/actions-equipe-comptes";
import { listDemoSites, listDemoStaff } from "@/lib/demo-staff-store";
import { createAdminClient } from "@/lib/supabase/admin";
import { lireAccesEquipeServeur } from "@/lib/staff-access-server";
import ParametresShellTabs, { type ParametresTab } from "@/components/parametres-shell-tabs";
import SoftwareSettingsPanel from "@/components/software-settings-panel";
import CashSecuritySettings, { type CashSecuritySettings as CashSecurityInitial } from "@/components/cash-security-settings";
import ModularPackImporter from "@/components/modular-pack-importer";

export const dynamic = "force-dynamic";
export const metadata = { title: "Paramètres — PâtisGest" };

/**
 * US-15.1 — paramètres de l'établissement. Le propriétaire règle l'identité
 * légale ; les autres rôles la consultent en lecture (ils en ont besoin pour
 * comprendre un ticket) mais ne peuvent pas la modifier.
 *
 * Mode pilote local : pas de base distante, on retombe sur l'identité de
 * session et les champs restent vides — la page doit s'ouvrir, pas planter.
 */
export default async function Parametres() {
  const [ctx, realCtx] = await Promise.all([requireSession(), getRealSessionContext()]);
  const isRealOwner = realCtx?.role === "proprietaire";
  const shopAccounts: ShopAccountItem[] = [];
  if (isRealOwner) {
    if (ctx.mode === "pilote-local") {
      for (const acc of Object.values(PILOT_ACCOUNTS)) {
        if (acc.clientId === ctx.clientId && (acc.role === "labo" || acc.role === "vendeur")) {
          shopAccounts.push({
            id: acc.utilisateurId,
            nom: acc.nom,
            email: acc.email,
            role: acc.role,
          });
        }
      }
    } else {
      try {
        const db = await createClient();
        const { data } = await db
          .from("utilisateurs")
          .select("id, nom, email, role")
          .eq("client_id", ctx.clientId)
          .in("role", ["labo", "vendeur"])
          .order("role")
          .limit(50);
        for (const row of (data ?? []) as { id: string; nom: string; email: string; role: string }[]) {
          if (row.role === "labo" || row.role === "vendeur") {
            shopAccounts.push({
              id: row.id,
              nom: row.nom,
              email: row.email,
              role: row.role,
            });
          }
        }
      } catch (ignoredErr) {
        /* fallback par rôle assuré dans OwnerAccountSwitcher */
        logIgnoredError("page", ignoredErr);
      }
    }
  }

  let etablissement: Etablissement = {
    nom: ctx.clientNom,
    adresse: null,
    telephone: null,
    nif: null,
    nis: null,
    rc: null,
  };
  if (ctx.mode === "supabase") {
    try {
      const supabase = await createClient();
      const { data } = await supabase
        .from("clients")
        .select("nom, adresse, telephone, nif, nis, rc")
        .eq("id", ctx.clientId)
        .maybeSingle();
      if (data) {
        etablissement = {
          nom: (data.nom as string) ?? ctx.clientNom,
          adresse: (data.adresse as string | null) ?? null,
          telephone: (data.telephone as string | null) ?? null,
          nif: (data.nif as string | null) ?? null,
          nis: (data.nis as string | null) ?? null,
          rc: (data.rc as string | null) ?? null,
        };
      }
    } catch (ignoredErr) {
      // Base injoignable : on garde les valeurs de session, la page reste utile.
      logIgnoredError("page", ignoredErr);
    }
  }

  let accounts:ModulesCompte[]=[];
  let sites: SiteCompte[] = [];
  let sitesError = false;
  let modulesError=false;
  const equipeExperimentale = equipeExperimentaleActive();
  let equipe: EquipeDonnees = { demandes: [], approbations: [], invitations: [], membres: [] };
  let equipeError = true;
  let staffAccounts: StaffAccountSummary[] = [];
  let serviceRoleConfigured = false;
  /**
   * Mode démo locale : les sites et les comptes employés vivent dans le
   * répertoire temporaire `/tmp/patisgest-demo-directory.json`, pas dans Supabase.
   */
  if (ctx.role === "proprietaire" && ctx.mode === "pilote-local") {
    sites = listDemoSites().map((s) => ({ id: s.id, nom: s.nom, type: s.type, adresse: s.adresse }));
    staffAccounts = listDemoStaff().map((s) => ({
      id: s.id,
      nom: s.nom,
      email: s.email,
      role: s.role,
      telephone: s.telephone,
      siteIds: s.siteIds,
      createdAt: s.createdAt,
    }));
  } else if(ctx.role==='proprietaire' && ctx.mode==='supabase') {
    try {
      const db=await createClient();
      const admin = createAdminClient();
      serviceRoleConfigured = Boolean(admin);
      const [modulesResult, sitesResult] = await Promise.all([
        db.rpc('lister_acces_modules'),
        db.from('sites').select('id, nom, type, adresse', { count: 'exact' }).eq('client_id',ctx.clientId).order('nom').limit(1000),
      ]);
      modulesError=!!modulesResult.error || !Array.isArray(modulesResult.data);
      accounts=(modulesResult.data??[]) as ModulesCompte[];
      sitesError=!!sitesResult.error || sitesResult.count === null || sitesResult.count > 1000;
      sites=(sitesResult.data??[]) as SiteCompte[];
      if (admin) {
        const { data: utilRows } = await admin
          .from("utilisateurs")
          .select("id, nom, email, role, telephone, created_at")
          .eq("client_id", ctx.clientId)
          .in("role", ["labo", "vendeur"])
          .order("nom")
          .limit(500);
        const utilList = (utilRows ?? []) as {
          id: string;
          nom: string;
          email: string;
          role: "labo" | "vendeur";
          telephone: string | null;
          created_at?: string | null;
        }[];
        const siteMap = new Map<string, string[]>();
        const utilIds = utilList.map((u) => u.id);
        if (utilIds.length > 0) {
          // `equipe_sites` n'existe que sur les bases où le brouillon 104 a été appliqué :
          // une erreur ici ne doit pas casser la page, seuls les sites manquent.
          const { data: links } = await admin
            .from("equipe_sites")
            .select("utilisateur_id, site_id")
            .in("utilisateur_id", utilIds)
            .limit(2000);
          for (const l of (links ?? []) as { utilisateur_id: string; site_id: string }[]) {
            const arr = siteMap.get(l.utilisateur_id) ?? [];
            arr.push(l.site_id);
            siteMap.set(l.utilisateur_id, arr);
          }
        }
        staffAccounts = utilList.map((u) => ({
          id: u.id,
          nom: u.nom,
          email: u.email,
          role: u.role,
          telephone: u.telephone ?? null,
          siteIds: siteMap.get(u.id) ?? [],
          createdAt: u.created_at ?? "",
        }));
      }
      if (equipeExperimentale && !sitesError) {
        const [demandes, approbations, invitations, membres] = await Promise.all([
          db.rpc('equipe_lister_demandes'), db.rpc('equipe_lister_approbations'), db.rpc('equipe_lister_invitations'), db.rpc('equipe_lister_membres'),
        ]);
        equipeError = !!demandes.error || !!approbations.error || !!invitations.error || !!membres.error ||
          !Array.isArray(demandes.data) || !Array.isArray(approbations.data) || !Array.isArray(invitations.data) || !Array.isArray(membres.data) ||
          (demandes.data?.length ?? 0) > 500 || (approbations.data?.length ?? 0) > 500 || (invitations.data?.length ?? 0) > 500 || (membres.data?.length ?? 0) > 500;
        if (!equipeError) equipe = { demandes: demandes.data, approbations: approbations.data, invitations: invitations.data, membres: membres.data } as EquipeDonnees;
      }
    } catch { modulesError=true; sitesError=true; equipeError=true; }
  }

  // NF-10 — journal d'audit : lecture réservée au propriétaire (RLS migration 40).
  // `migrationAbsente` distingue une base pas encore migrée (message d'action,
  // pas d'alarme) d'une vraie erreur de lecture.
  let lignesAudit: LigneAudit[] = [];
  let auditError = false;
  let auditMigrationAbsente = false;
  if (canReadAudit(ctx.role) && ctx.mode === "supabase") {
    try {
      const db = await createClient();
      const { data, error } = await db
        .from("journal_audit")
        .select("id, cree_le, acteur_email, acteur_id, action, table_cible, ligne_id, details")
        .eq("client_id", ctx.clientId)
        .order("cree_le", { ascending: false })
        .limit(200);
      if (error) {
        // 42P01 = relation absente ; PGRST205 = table inconnue du cache PostgREST.
        auditMigrationAbsente = error.code === "42P01" || error.code === "PGRST205";
        auditError = !auditMigrationAbsente;
      } else {
        lignesAudit = (data ?? []) as LigneAudit[];
      }
    } catch {
      auditError = true;
    }
  }

  // Loi 18-07 — commandes portant des données personnelles (nom, téléphone).
  // `cakes` sert le comptoir comme la vitrine : c'est la seule table à nettoyer.
  let commandesPerso: { numero: string; nom: string; date: string }[] = [];
  let migrationPersoActive = true;
  if (canReadAudit(ctx.role) && ctx.mode === "supabase") {
    try {
      const db = await createClient();
      const { data, error } = await db
        .from("cakes")
        .select("numero, client_nom, date_event")
        .eq("client_id", ctx.clientId)
        .not("client_nom", "ilike", "Client anonymise%")
        .order("date_event", { ascending: false })
        .limit(200);
      if (!error) {
        commandesPerso = ((data ?? []) as { numero: string; client_nom: string; date_event: string }[])
          .map((c) => ({ numero: c.numero, nom: c.client_nom, date: c.date_event }));
      }
      // La sonde porte sur la table apportée par la migration 42 : interroger
      // `cakes` (migration 03) ne dirait rien de l'état de la 42.
      const sonde = await db.from("demandes_donnees").select("id", { head: true, count: "exact" }).limit(1);
      migrationPersoActive = !sonde.error;
    } catch {
      migrationPersoActive = false;
    }
  }

  // Vitrine : sites + recettes du catalogue. Lecture réservée au personnel
  // connecté (RLS) ; en mode pilote local il n'y a pas de base, la section
  // est simplement masquée.
  let sitesVitrine: SiteVitrine[] = [];
  let recettes: RecetteVitrine[] = [];
  if (ctx.mode === "supabase") {
    try {
      const supabase = await createClient();
      const [sitesRes, famillesRes, versionsRes] = await Promise.all([
        supabase
          .from("sites")
          .select("id, nom, subdomain, publication")
          .eq("client_id", ctx.clientId)
          .order("nom"),
        supabase
          .from("recette_familles")
          .select("id, nom, nom_vitrine, description_vitrine, photo_vitrine, visible_vitrine, ordre_vitrine, produit_id")
          .eq("client_id", ctx.clientId)
          .order("nom")
          .limit(200),
        supabase.from("recette_versions").select("famille_id").eq("client_id", ctx.clientId).limit(500),
      ]);

      const familles = (famillesRes.data ?? []) as {
        id: string;
        nom: string;
        nom_vitrine: string | null;
        description_vitrine: string | null;
        photo_vitrine: string | null;
        visible_vitrine: boolean;
        ordre_vitrine: number;
        produit_id: string | null;
      }[];

      // Les prix de vente viennent d'`articles` : la vitrine les lit via la
      // vue publique, l'écran d'admin les lit ici (même valeur, même source).
      const produitIds = familles.map((f) => f.produit_id).filter((id): id is string => !!id);
      const articlesRes = produitIds.length
        ? await supabase.from("articles").select("id, pv_ht, unite").in("id", produitIds)
        : { data: [] as { id: string; pv_ht: number; unite: string }[] };
      const articles = new Map(
        ((articlesRes.data ?? []) as { id: string; pv_ht: number; unite: string }[]).map((a) => [a.id, a]),
      );

      const avecVersions = new Set(
        ((versionsRes.data ?? []) as { famille_id: string }[]).map((v) => v.famille_id),
      );

      const visiblesParClient = familles.filter((f) => f.visible_vitrine).length;
      sitesVitrine = ((sitesRes.data ?? []) as { id: string; nom: string; subdomain: string | null; publication: string }[])
        .map((s) => ({
          id: s.id,
          nom: s.nom,
          sousDomaine: s.subdomain,
          publication: s.publication,
          recettesVisibles: visiblesParClient,
        }));

      recettes = familles.map((f) => {
        const article = f.produit_id ? articles.get(f.produit_id) : undefined;
        return {
          id: f.id,
          nom: f.nom,
          nomVitrine: f.nom_vitrine,
          description: f.description_vitrine,
          photo: f.photo_vitrine,
          visible: f.visible_vitrine,
          ordre: f.ordre_vitrine,
          // Même règle que la vue publique : 0 → null (« prix sur demande »).
          prixHt: article && Number(article.pv_ht) > 0 ? Number(article.pv_ht) : null,
          unite: article?.unite ?? null,
          aDesVersions: avecVersions.has(f.id),
        };
      });
    } catch (ignoredErr) {
      // Base injoignable : la page reste utile, la section vitrine est vide.
      logIgnoredError("page", ignoredErr);
    }
  }

  const advancedMode = readAdvancedMode((await cookies()).get(ADVANCED_MODE_COOKIE)?.value);
  // Lecture utilisée pour le numéro d'alerte : sans objet en mode « tout
  // gratuit » côté verrouillage, mais le téléphone reste utile aux alertes de
  // coupure Internet, donc on interroge quand même la base.
  const [essaiStatut, accesEquipeData] = await Promise.all([
    ctx.mode === "supabase" ? lireStatutEssaiServeur() : Promise.resolve(null),
    ctx.role === "proprietaire" && ctx.mode === "supabase"
      ? lireAccesEquipeServeur(ctx.clientId)
      : Promise.resolve(null),
  ]);
  const paiementOuvert = paiementActif();
  const owner = ctx.role === "proprietaire";
  const scopeKey = ctx.mode === "supabase" ? ctx.clientId : "demo";
  const guideScopeKey = `${ctx.clientId}:${ctx.authUserId}`;
  let cashSecurity: CashSecurityInitial | null = null;
  if (owner && ctx.mode === "supabase") {
    try {
      const db = await createClient();
      const [{ data }, { data: pinConfigure }] = await Promise.all([
        db.from("clients").select("plafond_remise_vendeur_pct, plafond_sortie_vendeur_da, plafond_sorties_jour_vendeur_da, plafond_credit_vendeur_da, encaisser_timbre_fiscal").eq("id", ctx.clientId).maybeSingle(),
        db.rpc("patisgest_pin_patron_configure"),
      ]);
      if (data) {
        const row = data as unknown as Record<string, unknown>;
        cashSecurity = { pinConfigure: Boolean(pinConfigure), plafondRemiseVendeurPct: Number(row.plafond_remise_vendeur_pct ?? 0), plafondSortieVendeurDa: Number(row.plafond_sortie_vendeur_da ?? 0), plafondSortiesJourVendeurDa: Number(row.plafond_sorties_jour_vendeur_da ?? 0), plafondCreditVendeurDa: Number(row.plafond_credit_vendeur_da ?? 0), encaisserTimbreFiscal: row.encaisser_timbre_fiscal !== false };
      }
    } catch (error) { logIgnoredError("parametres:securite-caisse", error); }
  }

  // Même ancre d'ancienneté que le layout : le statut affiché dans
  // Paramètres correspond exactement à la visibilité du Guide.
  let accountCreatedAtIso: string | null = null;
  if (ctx.mode === "supabase") {
    try {
      const db = await createClient();
      const { data } = await db
        .from("utilisateurs")
        .select("created_at")
        .eq("auth_user_id", ctx.authUserId)
        .maybeSingle();
      const raw = (data as { created_at?: string | null } | null)?.created_at;
      accountCreatedAtIso = typeof raw === "string" && raw.trim() ? raw : null;
    } catch {
      accountCreatedAtIso = null;
    }
  }

  const telephoneAlerte = (
    <TelephoneAlerteForm
      initialPhone={essaiStatut?.utilisateurTelephone ?? null}
      roleLabel={ROLE_LABELS[ctx.role]}
      scopeKey={scopeKey}
    />
  );

  const langue = (
    <section className="pg-card pg-card-pad" data-tour="settings-language">
      <div className="pg-card-head mb-0">
        <div>
          <h2>Langue de l’interface</h2>
          <p>Choisissez la langue d’affichage de PâtisGest.</p>
        </div>
        <LanguageSelector />
      </div>
    </section>
  );

  const modeNavigation = owner ? (
    <section className="pg-card pg-card-pad">
      <div className="pg-card-head mb-0">
        <div>
          <h2>Mode de navigation</h2>
          <p>Affichez uniquement les onglets essentiels ou tous les modules atelier.</p>
        </div>
        <AdvancedModeToggle initial={advancedMode} />
      </div>
    </section>
  ) : null;

  const apparence = (
    <section className="pg-card pg-card-pad">
      <h2>Apparence</h2>
      <div className="mt-4">
        <AppearanceSettings />
      </div>
    </section>
  );

  const preferencesContent = (
    <div className="pg-stack">
      {telephoneAlerte}
      {langue}
      {modeNavigation}
      {apparence}
      <SoftwareSettingsPanel
        scopeKey={scopeKey}
        guideScopeKey={guideScopeKey}
        accountCreatedAtIso={accountCreatedAtIso}
        showSoftware={owner}
        showGuide
      />
    </div>
  );

  const ownerTabs: ParametresTab[] = [
    {
      id: "catalogue",
      label: "Catalogue métier",
      icon: "box",
      content: (
        <div className="pg-stack">
          <section className="pg-card pg-card-pad">
            <h2>Catalogue Maître DZ 2026</h2>
            <p className="pg-muted">Ajoutez les matières, recettes et produits correspondant à votre activité. Les éléments déjà présents et vos prix ne seront pas remplacés.</p>
          </section>
          {ctx.mode === "supabase" ? (
            <ModularPackImporter mode="supabase" variant="settings" />
          ) : (
            <section className="pg-card pg-card-pad"><p>Le catalogue modulaire est disponible pour les établissements connectés.</p></section>
          )}
        </div>
      ),
    },
    {
      id: "commerce",
      label: "Mon commerce",
      icon: "box",
      content: (
        <div className="pg-stack">
          <ShopTradeProfileCard scopeKey={scopeKey} canEditTrades={owner} />
          <EtablissementForm
            etablissement={etablissement}
            mode={ctx.mode === "pilote-local" ? "demo" : "supabase"}
          />
          <SitesSettings sites={sites} error={sitesError} />
          {owner && <CashSecuritySettings initial={cashSecurity} mode={ctx.mode === "pilote-local" ? "demo" : "supabase"} />}
          <StorageModeSettings
            scopeKey={scopeKey}
            shopName={etablissement.nom}
            today={jourLocal()}
            appMode={ctx.mode === "pilote-local" ? "demo" : "supabase"}
            paiementOuvert={paiementOuvert && ctx.mode !== "pilote-local"}
          />
        </div>
      ),
    },
    {
      id: "equipe",
      label: "Équipe & accès",
      icon: "store",
      content: (
        <div className="pg-stack">
          {isRealOwner && (
            <OwnerAccountSwitcher
              shopName={ctx.clientNom}
              accounts={shopAccounts}
              isDemo={ctx.mode === "pilote-local"}
            />
          )}
          <BoutiqueStaffManager
            scopeKey={scopeKey}
            mode={ctx.mode === "pilote-local" ? "demo" : "supabase"}
            initialAccounts={accesEquipeData?.accounts ?? null}
            boutiques={
              ctx.mode === "supabase" && sites.length > 0
                ? sites.map((s) => ({ id: s.id, nom: s.nom, type: s.type }))
                : [{ id: "boutique-1", nom: ctx.clientNom || "Boutique principale", type: "boutique" }]
            }
            defaultOwnerPhone={accesEquipeData?.ownerPhone || essaiStatut?.utilisateurTelephone || etablissement.telephone || ""}
          />
          <TeamManagementPanel
            equipe={equipe}
            equipeError={equipeError}
            equipeExperimentale={equipeExperimentale}
            sites={sites}
            staffAccounts={staffAccounts}
            serviceRoleConfigured={serviceRoleConfigured}
            modeConnecte={ctx.mode === "supabase"}
            modeCompte={ctx.mode === "pilote-local" ? "demo" : "supabase"}
          />
          {ctx.mode === "supabase" ? (
            <ModulesSettings accounts={accounts} error={modulesError} />
          ) : (
            <section className="pg-card pg-card-pad">
              <h2>Accès aux modules</h2>
              <p className="pg-muted">Disponible avec un établissement connecté.</p>
            </section>
          )}
        </div>
      ),
    },
    {
      id: "preferences",
      label: "Préférences",
      icon: "settings",
      content: preferencesContent,
    },
    {
      id: "conformite",
      label: "Sauvegarde & conformité",
      icon: "shield",
      content: (
        <div className="pg-stack">
          {paiementOuvert && (
            <section className="pg-card pg-card-pad">
              <div className="pg-card-head">
                <div>
                  <h2>Abonnement</h2>
                  <p>Votre abonnement est géré par votre administrateur.</p>
                </div>
                <span className="pg-badge" data-tone="warning">Abonnement</span>
              </div>
            </section>
          )}
          {ctx.mode === "supabase" ? (
            <SauvegardePanel />
          ) : (
            <section className="pg-card pg-card-pad text-sm">
              <h2 className="font-bold">Sauvegarde &amp; restauration</h2>
              <p className="mt-1 pg-muted">
                Disponible avec un compte connecté : en démo locale, vos essais sont enregistrés dans ce navigateur.
              </p>
            </section>
          )}
          <Disclosure
            title="Options avancées & conformité"
            description="Vitrine publique, droits par employé, journal d’audit et données clients."
            icon="settings"
          >
            <div className="pg-stack">
              {ctx.mode === "supabase" && sitesVitrine.length > 0 && (
                <VitrineForm
                  role={ctx.role}
                  sites={sitesVitrine}
                  recettes={recettes}
                  domaine={process.env.PATISGEST_DOMAINE ?? DOMAINE_SERVICE_PAR_DEFAUT}
                />
              )}
              <ConformiteFiscalePanel
                mode={ctx.mode === "pilote-local" ? "demo" : "supabase"}
                today={jourLocal()}
              />
              <JournalAuditPanel
                lignes={lignesAudit}
                erreur={auditError}
                migrationAbsente={auditMigrationAbsente}
              />
              <DonneesPersonnellesPanel
                commandes={commandesPerso}
                migrationActive={migrationPersoActive}
              />
            </div>
          </Disclosure>
        </div>
      ),
    },
  ];

  const staffTabs: ParametresTab[] = [
    { id: "preferences", label: "Préférences", icon: "settings", content: preferencesContent },
    {
      id: "boutique",
      label: "Ma boutique",
      icon: "box",
      content: (
        <div className="pg-stack">
          <ShopTradeProfileCard scopeKey={scopeKey} canEditTrades={false} />
          <section className="pg-card pg-card-pad text-sm">
            <h2 className="font-bold">Boutique</h2>
            <ul className="mt-2 space-y-1 text-xs pg-muted">
              <li>Nom : <b>{etablissement.nom}</b></li>
              {etablissement.adresse && <li>Adresse : {etablissement.adresse}</li>}
              {etablissement.telephone && <li>Téléphone : {etablissement.telephone}</li>}
            </ul>
          </section>
        </div>
      ),
    },
  ];

  return (
    <div className="pg-stack">
      <PageIntro title="Paramètres" description={`${ctx.clientNom} · ${ROLE_LABELS[ctx.role]}`} />
      <ParametresShellTabs tabs={owner ? ownerTabs : staffTabs} />
    </div>
  );
}
