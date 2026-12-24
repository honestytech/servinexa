# API naming

The canonical TypeScript API namespace is **`/api/v1`**. Append these paths to
the configured API base; the browser's `/servinexa-api` transport prefix (or
`/admin/servinexa-api`) is a reverse-proxy mount, not part of the API contract.

| Scope                                    | Canonical prefix   | Example                                               |
| ---------------------------------------- | ------------------ | ----------------------------------------------------- |
| Authenticated customer/operator control  | `/api/v1/control`  | `GET /api/v1/control/studio/apps`                     |
| Runtime delivery and execution transport | `/api/v1/runtime`  | `POST /api/v1/runtime/hybrid/delivery`                |
| Origin-scoped public clients             | `/api/v1/public`   | `POST /api/v1/public/web-chat/:binding/conversations` |
| Machine service access                   | `/api/v1/service`  | `GET /api/v1/service/apps/:appId/metadata`            |
| Provider webhooks                        | `/api/v1/webhooks` | `POST /api/v1/webhooks/whatsapp/twilio/:connectionId` |
| Carrier XML-RPC USSD                     | `/api/v1/ussd`     | `POST /api/v1/ussd`                                   |

`GET /health` and `GET /ready` remain unversioned infrastructure probes.
The isolated synthetic `/test` service is not the platform API and retains
its own published test contract. Frozen Python reference routes are unchanged.

## Resource and method conventions

- Use lowercase, kebab-case path segments and plural collection nouns:
  `api-connections`, `channel-bindings`, `conversations`, `versions`.
- Use named IDs for resource members, with nested resources only where their
  scope is meaningful: `/apps/:appId/drafts/:id`.
- Keep genuine singletons such as `config`, `availability` and `onboarding`.
  Avoid redundant transport words such as a final `/endpoint` or `/webhook`
  when the namespace already explains the transport.
- Use `GET` for reads, `POST` for creation or explicit confirmed operations,
  `PUT` for configured resource replacement, `PATCH` for partial updates and
  `DELETE` for permitted deletion. Existing action suffixes such as `/publish`,
  `/confirm`, `/revoke` and `/reconcile` retain their existing semantics.
- Keep paging/filtering in query parameters. This naming change does not
  rename JSON fields, authored identifiers, stored roles, provider protocol
  fields or immutable references.

The shared `API_PATHS` constants in `packages/contracts/src/api-paths.ts` are
the source for new route/client prefixes. Existing declarations remain usable
through the compatibility mapping in `canonicalApiPath`; the composition
roots install `registerApiPaths` before registering routes. New route scopes
must remain unprefixed so aliases inherit the same Fastify encapsulation.

## Compatibility

| Existing path                                     | Canonical path                                   |
| ------------------------------------------------- | ------------------------------------------------ |
| `/control/api/...`                                | `/api/v1/control/...`                            |
| `/control/service-api/...`                        | `/api/v1/service/...`                            |
| `/runtime/api/...`                                | `/api/v1/runtime/...`                            |
| `/public/web-chat/...`                            | `/api/v1/public/web-chat/...`                    |
| `/channels/whatsapp/:accountId/webhook`           | `/api/v1/webhooks/whatsapp/:accountId`           |
| `/channels/whatsapp/twilio/:connectionId/webhook` | `/api/v1/webhooks/whatsapp/twilio/:connectionId` |
| `/webhooks/meta/whatsapp/:appSlot`                | `/api/v1/webhooks/meta/whatsapp/:appSlot`        |
| `/api/v1/ussd/endpoint`                           | `/api/v1/ussd`                                   |

Both URLs execute the same scoped handler, schemas, authentication, parsers,
authorization and admission budgets. Mutating requests are not redirected.
Aliases are registered only when the original route is registered; they do not
enable optional features or wire an otherwise unregistered service.

First-party control clients use canonical URLs. Existing gateway/provider
configuration and signed webhook URLs are not automatically rewritten.
Changing a provider's pinned external URL still requires its explicit reviewed
configuration and routing approval; signing uses that exact configured URL.

## Deployment boundary

This is a source-level migration, not evidence that the accepted installation
serves the new URLs. Apply API aliases and the matching proxy configuration
before or with the clients that use them. Keep old proxy locations for older
clients. Public-site proxy templates expose only the existing control scope
under its new name, with the same limits; they do not expose Runtime, machine,
USSD, provider or anonymous-chat routes.

Deployment, provider activation and removal of compatibility aliases require
separate approval. No alias-removal date is assumed.
