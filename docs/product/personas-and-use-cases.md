# Developer account model

Servinexa is a workflow orchestration platform, not a CRM or ERP.

## Simple customer access

**One Developer account manages the customer's workspace and apps.** No customer
role selection, team setup or separate accounts for business responsibilities
are required.

The Developer account can:

- Build workflows, save drafts and run bounded Sandbox previews.
- Manage apps, publications, integrations and channel configuration.
- Accept workspace commercial terms and request Production activation.
- Inspect the workspace's service usage and billing.

Anyone with a verified Google account can create an isolated workspace when
public signup is enabled. Sandbox is free within workspace resource and usage
limits. Only a Servinexa Operator can authorize Production after the applicable
commercial and technical checks; business verification is handled externally,
not through a required Developer document-upload journey.
Developers cannot approve themselves or gain access to another workspace.

Servinexa's **Operator** is separate internal staff access for authorized platform
onboarding, review and operations. It is not a customer account option.
Channel end users do not need Studio accounts. External providers and business
systems are integrations, not additional platform users.

## Implementation boundaries

The customer-facing Developer account uses the existing internal `admin`
permission checks in
[`control-plane.ts`](../../packages/contracts/src/control-plane.ts).
Do not introduce a new `developer` authorization role or rename stored roles.
Existing restricted `editor`/`viewer` memberships remain restricted for
compatibility; they are not promoted or offered as the standard account model.

The public homepage presents the platform, Sandbox-to-Production journey and
billing, with `/signup` and `/login` entry points. Google remains the sign-in
provider; existing isolated self-registration creates a private workspace,
never access to another customer's apps. Facebook login is not implemented.
Local previews use explicitly labeled synthetic accounts, not real Google signup.

Saving, publishing, commercial activation and technical Production approval
remain distinct operations. A Developer account does not bypass tenant isolation,
quotas, permissions or approval gates.

Platform billing concerns Servinexa's own service. CRM/ERP modules remain outside
scope; customer systems may be connected through approved generic integrations
without rebuilding them inside Servinexa.

See [architecture](../../ARCHITECTURE.md),
[commercial requirements](../readiness/commercial-team-requirements.md) and
[environment boundaries](../environments-and-runtime-placement.md).
