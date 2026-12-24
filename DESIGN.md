# UI design reference

Studio is a canvas-first editor; Admin is a separate operator surface.
Behavior and permission boundaries take precedence over presentation.

## Studio invariants

- Open every canonical experience, including legacy-compatible definitions,
  directly on the modern canvas. Do not require an opt-in or dirty the draft
  merely by opening it.
- Put editing on the canvas. The right drawer is for global flow settings,
  not a second node editor; loading a flow must not automatically open an editor.
- Preserve manual node positions, connections, ordering, canonical variable
  references and import/export round trips.
- Keep the phone simulator separate and compact. Simulation is not publication,
  provider verification or production activation.
- Keep working changes, saved drafts and immutable published versions distinct.
  Saving must not publish; deleting a saved draft must not change the live flow.
- Show an app's immutable Sandbox/Production environment without treating it as
  runtime placement or approval. Promotion produces a separate Production draft,
  never automatic publication, copied credentials or provider activation.
- Keep authenticated mock-only preview document-free; request workspace-level
  verification for Production, not a new KYC case per app or channel. See
  [environment boundaries](docs/environments-and-runtime-placement.md).
- Apply permissions to controls and server actions. Preserve tenant/app
  selection, conflict handling and localization.

## Interaction

Use existing Fluent components, theme tokens and shared patterns. Icon controls
need accessible names and tooltips; dialogs need keyboard/focus behavior.
Keep canvas controls compact without hiding required actions on narrow screens.
Use clear success/error feedback without claiming a save, publication or
activation that the server did not confirm.

The Studio workspace uses a dense console layout
(`web/app/styles/shared/console.css`, scoped to `.app-shell`): a light 48 px
top bar with a breadcrumb (workspace / app switcher), an environment pill
(amber Sandbox, green Production), the app status, and one account menu (an
avatar button) that holds the workspace name, role, API connection, interface
language, email sign-in, the Studio guide and Sign out; a grouped
Build/Operate sidebar (Back to My apps and navigation only) that
collapses to a 56 px icon rail (toggle or Ctrl/Cmd+B; only the collapsed
choice is stored), compact page headings, a one-line availability strip and
bordered panels without shadows. Canvas toolbars group borderless 36 px icon
buttons; floating groups use the popover shadow. Controls are 32 px for fine
pointers (`pointer: fine`) and return to 44 px touch targets for coarse
pointers; never go below 24 px (WCAG 2.5.8). Website and Admin keep 44 px
controls.

My apps shares the same top bar (workspace / My apps, the environment pill
and the account menu) and lists apps in one table (app, code, live version,
status, availability, updated, Open) under a search field, a summary strip
built only from real data (app count, AI credits, role, production access)
and the environment guidance line. On phones the table keeps app, status and
Open; the other columns are on the app's Overview.

## Public identity

The approved Nexus mark joins violet and teal shapes in an X with an open seam.
Use the supplied outlined SVG masters through `web/components/brand-mark.tsx`,
not a redrawn mark or a gradient tile. The horizontal lockup belongs in public
navigation; compact product placements use the mark and outlined wordmark.
Use a 24 px minimum standalone mark, a 32 px minimum beside the wordmark, and
clear space of at least one-quarter of the mark width. Light/dark variants
follow the selected public theme without changing accessible brand-link names.

The supplied [Nexus design guide](docs/Servinexa-Design-Guide.pdf) is the identity
reference. `web/lib/design-tokens.json` and
`web/app/styles/foundation/design-kit.css` retain its supplied tokens.
`web/lib/public-theme.ts` maps these into genuine Fluent themes shared by the
website, Studio and Admin; foundation compatibility variables preserve existing
feature styles and cascade order. Primary violet is `#5142B9`, detail/focus violet
is `#6455D7`, and signal teal is `#2FD3BD`. Use signal teal only as decoration,
never as the only status cue. Keep system-native typography, localized labels,
visible focus, touch-sized controls (see Interaction) and semantic state labels. Public icons remain
Lucide glyphs in shared tinted tiles; do not copy the kit's HTML demo controls
over Fluent controls or imitate other platforms' or providers' marks.

Reusable SVG assets live in `web/public/brand/`: `servinexa-mark.svg`,
`servinexa-logo.svg` for light backgrounds and `servinexa-logo-dark.svg` for dark
backgrounds, with separate mark and wordmark variants. `web/app/icon.svg` and
`apple-icon.png` use the kit's app-icon assets. Preserve the masters' colors,
aspect ratios and outlined lettering.

## Sources of truth

Style ownership lives in `web/app/styles/`: `foundation/` owns tokens, base
elements and system preferences; `shared/` owns Fluent adapters, controls and
shell layout; `features/` owns catalogue, authoring, inspector, connections,
onboarding, history and previews; `canonical/` owns canonical canvas surfaces.
`globals.css` and `studio/studio.css` are ordered import manifests, loaded after
the root's `@xyflow` stylesheet. Existing cross-feature readability, accessibility,
spacing and responsive overrides remain explicitly sequenced in `cascade/`;
do not regroup them or append new feature rules there. New feature-local styles
belong beside their feature, not in an entrypoint. Public widget CSS stays separate.

`web/components/dashboard.tsx` coordinates the editing session and guarded
actions. `draft-lifecycle-dialogs.tsx` owns save/delete/publication confirmations;
`studio-panels.tsx` owns inspector/draft shells; `workspace-sidebar.tsx` and
`use-workspace-navigation.ts` own navigation presentation and responsive/focus
behavior. `saved-draft-history.tsx` and `delivery-outbox.tsx` own their record
presentation. `web/components/experience-canvas.tsx` owns canvas interaction.
The canonical Studio browser regressions in `web/e2e/` cover desktop/mobile
behavior, existing menus, saved positions and publication boundaries.

See [architecture](ARCHITECTURE.md) for ownership, [deployment](docs/deployment.md)
for visual verification of the live build, and the
[contributor instructions](.github/copilot-instructions.md) for implementation rules.
