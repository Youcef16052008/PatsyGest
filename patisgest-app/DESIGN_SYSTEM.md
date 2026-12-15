# PâtisGest Design System — "Atelier Precision"

Structured 4-phase UI/UX overhaul architecture and incremental rollout guide.

## 1. UI/UX Audit & Design System Direction

### Key Weaknesses Found in the Legacy Interface
1. **Invisible Executive Hero on First Paint**: `03-bakery-rtl-dashboard.css` delayed `.pg-owner-hero-copy > *` behind `opacity: 0` staggered `@keyframes` animations, leaving a blank container above the fold on initial render.
2. **Overlapping Floating Controls**: `PatiAssistantDrawer` and `.pg-tour-fab` shared the exact bottom-right coordinates (`bottom: 12–16px; inset-inline-end: 14–16px`), clipping the assistant label.
3. **Token & CSS Cascade Debt**: 10 CSS files overlapped; `appearance.css` collapsed `slate-400/500/600` into one muted value and remapped `violet-*` to green; `refinement.css` applied heavy drop shadows and `translateY(-2px)` hover jumps to secondary buttons.
4. **Fragmented Interactive Primitives**: Four incompatible tab implementations (`DashboardShellTabs`, `ParametresShellTabs`, `.pg-segment`, `.pg-filter`) lacked WAI-ARIA arrow-key navigation; no unified `Button` / `Field` / `Card` primitives existed.
5. **Chromatic & Density Clashes**: Raw neon chart hues (`#16a34a`, `#2563eb`, `#7c3aed`) and legacy purple tour highlights (`#6d28d9`) clashed with the calm botanical forest-green atelier palette.

### Recommended Direction
**Tailored Minimal Operational System ("Atelier Precision")** combining **Linear/Stripe structural clarity** (1px hairlines, strict 4px/8px grid, tabular numerals, sub-160ms feedback) with **Radix UI accessibility semantics** (roving `tabIndex`, `focus-visible`, RTL support) and PâtisGest's warm artisanal craft (`Fraunces` display headlines + `Manrope` UI sans + deep forest green `#1F513B`).

## 2. Design System Foundation (`src/app/styles/00-tokens.css` & `src/lib/design-tokens.ts`)

| Token | Light Mode | Dark Mode | Purpose |
| :--- | :--- | :--- | :--- |
| `--ds-bg-canvas` | `#F7F6F2` | `#111613` | Neutral page canvas |
| `--ds-bg-surface` | `#FFFFFF` | `#18201B` | Primary card / dialog surface |
| `--ds-bg-elevated` | `#FFFFFF` | `#1D2721` | Elevated panels / popovers / sticky POS bars |
| `--ds-bg-subtle` | `#EFEDE7` | `#202A24` | Track / muted fill |
| `--ds-border-subtle` | `#E4E1D8` | `#2A3730` | Hairline card & divider borders |
| `--ds-border-default` | `#CBC6B9` | `#3C4D43` | Interactive control borders |
| `--ds-text-primary` | `#141C17` | `#F3F6F4` | Primary copy (>= 14:1 contrast) |
| `--ds-text-secondary` | `#39443E` | `#C7D3CB` | Secondary copy (WCAG AA >= 8.5:1) |
| `--ds-text-muted` | `#56635B` | `#9AA99F` | Secondary metadata (WCAG AA >= 5.3:1) |
| `--ds-accent` | `#1F513B` | `#2D7455` | Primary actions & active indicators |
| `--ds-danger` | `#B91C1C` | `#DC2626` | Destructive actions & errors |
| `--ds-success-ink` / `soft` | `#14532D` / `#E6F4EC` | `#86EFAC` / `#163125` | Positive status |
| `--ds-warning-ink` / `soft` | `#78350F` / `#FEF3C7` | `#FCD34D` / `#362611` | Attention / low stock |

- **Typography FR / AR & Numeric Precision**:
  - **Display**: `Fraunces` (`--ds-font-display`) for executive headings, storefront titles, and auth headlines.
  - **UI Body (FR)**: `Manrope` (`--ds-font-sans`).
  - **UI Body (AR / RTL)**: `IBM Plex Sans Arabic` (`--ds-font-arabic`, loaded via `next/font/google` with `preload: false`, `display: "swap"`), applied automatically under `[dir="rtl"]` including thermal tickets (`.sale-ticket`) and `/connexion`, with tuned `line-height: 1.6`.
  - **Tabular Numerals**: Global `font-variant-numeric: tabular-nums` enforced on `.ds-num`, `.pg-num`, KPI figures, monetary `DA` / `دج` amounts, cart totals, and financial table columns.
- **Spacing Grid**: Strict `4 / 8 / 12 / 16 / 20 / 24 / 32 / 40px`.
- **Control Heights**: `36px` (`sm`), `40px` (`md` — unified across inputs, selects, buttons, tabs), `44px` (`lg` — auth & standard touch), **`48px` (`pos` / `--ds-control-pos` — counter POS & Kitchen Display System targets for flour-dusted hands)**.
- **Border Radii**: `4px` (`xs`), `6px` (`sm`), `8px` (`md` controls), `12px` (`lg` cards/containers), `16px` (`xl` dialogs).
- **Motion**: `120ms` fast / `160ms` base using `cubic-bezier(0.16, 1, 0.3, 1)`, compositor-only (`transform`, `opacity`), strict `prefers-reduced-motion: reduce` support.

## 3. Core Component Primitives (`src/components/ui/`)
- **`Button` / `buttonClasses`** (`button.tsx`): `primary`, `secondary`, `ghost`, `destructive` (alias `danger`); sizes `sm | md | lg | pos` (`48px` POS target); built-in `loading` spinner (`aria-busy`), disabled state (`opacity: 0.52`), crisp `scale(0.985)` press, and 2px `focus-visible` ring.
- **`Badge`** (`badge.tsx`): Semantic tones `neutral | accent | success | warning | danger | info`, sizes `sm | md`, WCAG AA contrast in Light & Dark modes.
- **`StatCard`** (`stat-card.tsx`): Single-elevation executive KPI card with kicker/label, `tabular-nums` primary value, optional `Badge` trend, and muted metadata line.
- **`PageHeader`** (`page-header.tsx`): Unified page/section header (kicker, title, description, right-aligned action slot).
- **`EmptyState`** (`empty-state.tsx`): Consistent, actionable empty states across dashboard, KDS, planning, stock, and back-office modules.
- **`Tabs`** (`tabs.tsx` + `src/lib/ui-tabs.ts`): `underline` (page workspaces) & `segmented` (inline switches), roving `tabIndex`, RTL-aware `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation.
- **`Field` / `Input` / `Select` / `Textarea`** (`form-field.tsx`): Unified 40px height, crisp labels, optional markers, hints, and `aria-invalid` + icon-paired error messages.
- **`Card` / `CardHeader` / `CardBody` / `CardFooter`** (`card.tsx`): Single-elevation surface with hairline dividers instead of nested boxes.
- **`FeedbackBanner`** (`feedback.tsx`): Semantic `info | success | warning | error` status messaging with icon + WCAG AA contrast.
- **`ConfirmDialog`** (`confirm-dialog.tsx`): Accessible confirmation dialog with primary/destructive action hierarchy.

## 4. Field Ergonomics & RTL Standards
1. **Counter POS (`/caisse`)**:
   - Every frequent counter action (product multipliers, weight shortcuts, discount pills, cart `+/-` steppers, payment mode chips, cash bill shortcuts, and sticky checkout CTA) meets `>= 48x48px` (`size="pos"` / `min-h-12`).
   - Clear semantic separation between Cash (`Espèces` + `Timbre fiscal LF 2026` + high-contrast `À rendre` / `Manque` callout), BaridiMob/CIB, Split (`Mixte`), and Client Credit.
   - Zero floating-button overlap: `.pg-tour-fab` and `PâtiAssistant` automatically lift above `.pg-pos-sticky-bar` via `body:has(.pg-pos-sticky-bar)` across phone (`<= 639px`), tablet (`640–1039px`), and desktop (`>= 1040px`).
2. **Kitchen Display System (`/production`)**:
   - Readable from 2 meters on wall-mounted tablets: clear urgency badges (`AUJOURD’HUI` vs `DEMAIN`), large client/product + portions typography (`text-lg`/`text-xl tabular-nums`), unmistakable high-contrast red allergy banner (`bg-red-700 border-2 border-red-900 text-white`), accented brief box (`border-s-4`), and full-width `48px` tactile stage buttons.
3. **Guided Closing (`/cloture`)**:
   - Step-by-step Algerian denomination counter (`2000 → 10 DA`) with tactile `+/-` steppers and live subtotals for sellers; prominent green `0 DA` vs quantified variance reconciliation banner for owners.
4. **Native Arabic RTL & Responsive Hygiene**:
   - All layout spacing, alignment, borders, and positioning use logical CSS/Tailwind properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start`, `text-end`, `border-s`, `inset-inline-start/end`, `margin-inline-start/end`).
   - Directional icons (`arrow`, `chevron`, `logout`) flip automatically under `[dir="rtl"]` via `.pg-rtl-flip`.
   - All data tables wrap in `.pg-table-wrap` / `overflow-x-auto` to prevent horizontal overflow on `360px` phones.
   - `/connexion` skips ambient video download on mobile viewports (`< 900px`), `saveData`, and `slow-2g`/`2g`/`3g` cellular links, keeping the sign-in form above the fold on `360px` screens.

## 5. Rollout History (Audit & Elevation Waves 1–4)
1. **Wave 1 — Design System Foundation & Primitives**: Loaded `IBM Plex Sans Arabic`, consolidated tokens in `00-tokens.css`, added `tabular-nums`, fixed dark-mode advisor severity contrast and thermal ticket RTL font, eliminated FAB/sticky-bar collisions in `07-responsive-devices.css`, normalized `Button` (`pos`/`danger`) and created `Badge`, `EmptyState`, `PageHeader`, `StatCard`, plus `.pg-rtl-flip` in `workspace-icons.tsx`.
2. **Wave 2 — Shell, Navigation & Executive Dashboard**: Integrated compact FR/AR `LanguageToggle` in the app topbar, added domain tags (`Vente` / `Production` / `Stock` / `Finance` / `Réglages`) in the secondary navigation menu, converged `pilot-dashboard.tsx` KPIs onto `StatCard` + `Badge` + `EmptyState`, and harmonized `dashboard-charts.tsx` & `sales-chart.tsx` onto `--ds-*`/`--pg-*` tokens.
3. **Wave 3 — Critical Field Workspaces**: Upgraded `/caisse` (`sale-composer.tsx`, `sale-ticket.tsx`), `/cloture` (`seller-blind-closing.tsx`, `cloture-form.tsx`), `/production` KDS (`kitchen-lab-screen.tsx`, `tomorrow-lab-panel.tsx`), `express-onboarding.tsx`, `/connexion` (`maison-pistache.css` dead CSS pruned + 3G video guard + compact mobile hero), and `/vitrine/[slug]` (`page.tsx`, `vitrine-commande.tsx`).
4. **Wave 4 — RTL Logical Migration, Responsive Polish & Hygiene**: Migrated 383 physical directional Tailwind classes across 47 files and all remaining physical directional rules in `01-layout-core.css` & `02-specialized-pos.css` to logical properties, removed dead legacy `.pg-login*` CSS, wrapped all remaining unwrapped tables in `.pg-table-wrap`, and updated this documentation.
