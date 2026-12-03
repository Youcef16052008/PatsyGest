import test from "node:test";
import assert from "node:assert/strict";
import { ouvrirNavigateur, BASE } from "./helpers.mjs";
const options = {
  skip: process.env.PATISGEST_DEMO_E2E !== "true",
  timeout: 180000,
};
async function login(page, role = "Propriétaire") {
  await page.goto(`${BASE}/connexion`);
  await page.getByRole("button", { name: `Essayer · ${role}` }).click();
  await page.waitForURL("**/tableau-de-bord");
  await page.waitForLoadState("networkidle");
}
async function go(page, path) {
  await page.goto(`${BASE}/${path}`);
  await page.waitForLoadState("networkidle");
}
test(
  "DZ terrain : prix, emballage, sorties liées et solde salarié persistants",
  options,
  async () => {
    const browser = await ouvrirNavigateur();
    try {
      const page = await browser.newPage({
          viewport: { width: 1440, height: 1000 },
        }),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await login(page);
      await go(page, "simulation");
      await page
        .getByRole("button", { name: "Équipe & Salaires", exact: true })
        .click();
      await page
        .getByRole("button", { name: "+ Ajouter à l’équipe", exact: true })
        .click();
      const worker = page.locator("div.rounded-xl.border.p-3").last();
      await worker.getByLabel("Prénom / poste").fill("Terrain Employé");
      await worker.getByLabel("Site", { exact: true }).selectOption("Boutique");
      await page.waitForFunction(() =>
        JSON.parse(
          localStorage.getItem("patisgest-pricing-hub-v1-demo") ?? "{}",
        ).workers?.some(
          (w) => w.name === "Terrain Employé" && w.siteId === "Boutique",
        ),
      );
      await go(page, "caisse");
      const drawer = page.locator("details").filter({
        has: page.locator("summary").filter({ hasText: "Sorties du tiroir" }),
      });
      await drawer.locator("summary").click();
      await drawer.getByLabel("Nature").selectOption("avance_ouvrier");
      await drawer
        .getByLabel("Employé du site")
        .selectOption({ label: "Terrain Employé" });
      await drawer.getByLabel("Montant DA", { exact: true }).fill("1200");
      await drawer.getByLabel("Motif", { exact: true }).fill("Avance terrain");
      await drawer
        .getByRole("button", { name: "Enregistrer la sortie", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          JSON.parse(
            localStorage.getItem("patisgest-drawer-cashouts-v1-demo") ?? "[]",
          ).length === 1,
      );
      const entries = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("patisgest-drawer-cashouts-v1-demo")),
      );
      assert.equal(entries[0].siteId, "Boutique");
      assert.equal(entries[0].amountDa, 1200);
      assert.ok(entries[0].workerId);
      await go(page, "simulation");
      await page
        .getByRole("button", { name: "Équipe & Salaires", exact: true })
        .click();
      await page.getByText(/Avances tiroir du mois : 1/).waitFor();
      await page.reload();
      await page
        .getByRole("button", { name: "Équipe & Salaires", exact: true })
        .click();
      await page.getByText(/Avances tiroir du mois : 1/).waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
test(
  "DZ terrain : capacité, métadonnées et reçu, aucun montant pour labo",
  options,
  async () => {
    const browser = await ouvrirNavigateur();
    try {
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await login(page);
      await go(page, "cake-design");
      await page.getByText(/Capacité saisonnière —/).click();
      await page.getByLabel("Commandes / jour").fill("1");
      await page.getByLabel("Parts / jour").fill("50");
      await page.reload();
      await page.getByText(/Capacité saisonnière —/).click();
      assert.equal(await page.getByLabel("Commandes / jour").inputValue(), "1");
      const tools = page
        .locator("details")
        .filter({
          has: page
            .locator("summary")
            .filter({ hasText: "Retrait, modèle et reçu" }),
        })
        .first();
      await tools.locator("summary").click();
      await tools
        .getByLabel("Canal", { exact: true })
        .selectOption("instagram");
      await tools.getByLabel("Heure de retrait").fill("14:30");
      await tools.getByLabel("Mode de l’acompte").selectOption("baridimob");
      await tools.getByLabel("Langue du reçu").selectOption("ar");
      const href = await tools
        .getByRole("link", { name: "WhatsApp", exact: true })
        .getAttribute("href");
      assert.match(decodeURIComponent(href), /وصل الطلب/);
      await page.reload();
      await tools.locator("summary").click();
      assert.equal(
        await tools.getByLabel("Heure de retrait").inputValue(),
        "14:30",
      );
      assert.equal(
        await tools.getByLabel("Canal", { exact: true }).inputValue(),
        "instagram",
      );
      await login(page, "Laboratoire");
      await go(page, "cake-design");
      assert.equal(await page.locator(".pg-cake-money").count(), 0);
      assert.equal(
        await page.getByRole("link", { name: "WhatsApp", exact: true }).count(),
        0,
      );
      assert.equal(
        await page
          .getByRole("button", { name: "Copier le reçu", exact: true })
          .count(),
        0,
      );
      assert.equal(await page.getByText(/\d[\d ,. ]*DA\b/).count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  "DZ terrain : emballage par produit, mode essentiel et clôture sans double déduction",
  options,
  async () => {
    const browser = await ouvrirNavigateur();
    try {
      const page = await browser.newPage({
          viewport: { width: 390, height: 844 },
        }),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await login(page);
      await go(page, "simulation");
      const price = page
        .locator("form")
        .filter({
          has: page.getByLabel("Prix Caisse (DA TTC)", { exact: true }),
        })
        .first();
      await price.locator("select").selectOption("140");
      await page.reload();
      assert.equal(await price.locator("select").inputValue(), "140");
      await page
        .getByRole("button", { name: "Mode essentiel", exact: true })
        .click();
      assert.equal(await page.locator('nav a[href="/stocks"]').count(), 0);
      await page.reload();
      await page.waitForLoadState("networkidle");
      assert.equal(
        await page
          .getByRole("button", { name: "Mode essentiel", exact: true })
          .getAttribute("aria-pressed"),
        "true",
      );
      await page
        .getByRole("button", { name: "Mode essentiel", exact: true })
        .click();
      await go(page, "caisse");
      const drawer = page
        .locator("details")
        .filter({
          has: page.locator("summary").filter({ hasText: "Sorties du tiroir" }),
        });
      await drawer.locator("summary").click();
      await drawer.getByLabel("Montant DA", { exact: true }).fill("500");
      await drawer
        .getByLabel("Motif", { exact: true })
        .fill("Marché validation");
      await drawer
        .getByRole("button", { name: "Enregistrer la sortie", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          JSON.parse(
            localStorage.getItem("patisgest-drawer-cashouts-v1-demo") ?? "[]",
          ).length === 1,
      );
      await go(page, "cloture");
      const form = page
        .locator("form")
        .filter({
          has: page.getByRole("button", {
            name: "Enregistrer la clôture",
            exact: true,
          }),
        });
      await form
        .getByLabel("Fond de caisse initial (DA)", { exact: true })
        .fill("1000");
      await form
        .getByLabel("Espèces comptées (DA)", { exact: true })
        .fill("5000");
      await form.getByLabel(/Corriger une clôture/).check();
      await form
        .getByRole("button", { name: "Enregistrer la clôture", exact: true })
        .click();
      await page.waitForFunction(() =>
        JSON.parse(localStorage.getItem("patisgest-demo-v1")).closings.some(
          (c) => c.site === "Boutique" && c.caisseBilan?.sortiesEspeces === 500,
        ),
      );
      let saved = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("patisgest-demo-v1"))
          .closings.filter((c) => c.site === "Boutique")
          .at(-1),
      );
      assert.equal(saved.caisseBilan.sortiesEspeces, 500);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        0,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
