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

## Public identity

The Servinexa mark is a routed workflow connector forming an "S", from a start
node to a signal-teal end node. `web/components/brand-mark.tsx` owns it for
the website, auth pages and Studio brand tiles; `web/app/icon.svg` and
`apple-icon.png` are its favicon renderings. `web/lib/public-theme.ts` owns the
public Servinexa Indigo ramp, cool neutrals and system-native type stacks
(display/text plus monospace for eyebrows, statuses and step numbers); public
icons are Lucide glyphs in shared tinted tiles. Use signal teal only as
decoration, never as the only status cue, and keep the mark decorative inside
labelled brand links. Do not imitate other platforms' or providers' marks.

Reusable SVG assets live in `web/public/brand/`: `servinexa-mark.svg`,
`servinexa-logo.svg` for light backgrounds and `servinexa-logo-dark.svg` for dark
backgrounds. The wordmarks use the same system-native font stack as the website.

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
