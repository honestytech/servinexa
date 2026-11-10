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
- Apply permissions to controls and server actions. Preserve tenant/app
  selection, conflict handling and localization.

## Interaction

Use existing Fluent components, theme tokens and shared patterns. Icon controls
need accessible names and tooltips; dialogs need keyboard/focus behavior.
Keep canvas controls compact without hiding required actions on narrow screens.
Use clear success/error feedback without claiming a save, publication or
activation that the server did not confirm.

## Sources of truth

`web/components/dashboard.tsx` composes the editor;
`web/components/experience-canvas.tsx` owns canvas interaction.
The canonical Studio browser regressions in `web/e2e/` cover desktop/mobile
behavior, existing menus, saved positions and publication boundaries.

See [architecture](ARCHITECTURE.md) for ownership, [deployment](docs/deployment.md)
for visual verification of the live build, and the
[contributor instructions](.github/copilot-instructions.md) for implementation rules.
