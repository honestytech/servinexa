import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import type { MetaCommerce } from "../infrastructure/meta-commerce.js";
import { ControlRejected } from "../application/control-policy.js";

export function registerMetaCommerce(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: MetaCommerce,
) {
  if (!service) return;
  const root = "/control/api/connect/apps/:appId/providers/:id/commerce";
  const params = {
    type: "object",
    additionalProperties: false,
    required: ["appId", "id"],
    properties: {
      appId: { type: "string", pattern: "^[a-f0-9]{32}$" },
      id: { type: "string", pattern: "^[a-f0-9]{32}$" },
    },
  };
  app.get(root, { schema: { params } }, (request) => {
    const { appId, id } = request.params as { appId: string; id: string };
    return service.status(actor(request), appId, id);
  });
  app.get(root + "/binding", {schema: {params}}, request => {
    const {appId, id} = request.params as {appId: string; id: string};
    return service.binding(actor(request), appId, id);
  });
  app.put(root + "/binding", {bodyLimit: 8192, schema: {params}}, request => {
    const {appId, id} = request.params as {appId: string; id: string};
    return service.saveBinding(actor(request), appId, id, request.body);
  });
  app.post(root + "/binding/catalog/discover", {bodyLimit: 1024, schema: {params}}, request => {
    const {appId, id} = request.params as {appId: string; id: string};
    return service.discoverBindingCatalog(actor(request), appId, id, request.body);
  });
  app.get(root + "/binding/history", {schema: {params}}, request => {
    const {appId, id} = request.params as {appId: string; id: string};
    return service.bindingHistory(actor(request), appId, id, request.query as Record<string, unknown>);
  });
  const operatorRoot = "/control/api/operator/workspaces/:tenantId/apps/:appId/providers/:id/commerce/binding";
  const operatorParams = {...params, required: [...params.required, "tenantId"], properties: {
    ...params.properties, tenantId: {type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"},
  }};
  app.get(operatorRoot, {schema: {params: operatorParams}}, request => {
    const {tenantId, appId, id} = request.params as {tenantId: string; appId: string; id: string};
    return service.binding(actor(request), appId, id, tenantId, true);
  });
  app.get(operatorRoot + "/history", {schema: {params: operatorParams}}, request => {
    const {tenantId, appId, id} = request.params as {tenantId: string; appId: string; id: string};
    return service.bindingHistory(actor(request), appId, id, request.query as Record<string, unknown>, tenantId, true);
  });
  app.get(root + "/settings/history", { schema: { params } }, request => {
    const { appId, id } = request.params as { appId: string; id: string };
    return service.settingsHistory(actor(request), appId, id, request.query as Record<string, unknown>);
  });
  app.get(root + "/settings/observations", { schema: { params } }, request => {
    const { appId, id } = request.params as { appId: string; id: string };
    return service.settingsObservations(actor(request), appId, id, request.query as Record<string, unknown>);
  });
  for (const suffix of ["/settings", "/settings/read"]) {
    app.post(root + suffix, { bodyLimit: 4096, schema: { params } }, request => {
      const { appId, id } = request.params as { appId: string; id: string };
      return service.settings(actor(request), appId, id, request.body, suffix.endsWith("/read"));
    });
  }
  app.post(
    root + "/catalog",
    { bodyLimit: 4096, schema: { params } },
    (request) => {
      const { appId, id } = request.params as { appId: string; id: string };
      return service.catalog(actor(request), appId, id, request.body);
    },
  );
  app.get(root + "/requests", { schema: { params } }, (request) => {
    const { appId, id } = request.params as { appId: string; id: string };
    const query = request.query as Record<string, unknown>;
    if (
      Object.keys(query).some((key) => key !== "cursor") ||
      (query.cursor !== undefined && typeof query.cursor !== "string")
    )
      throw new ControlRejected(422, "INVALID_PAGINATION");
    return service.requests(
      actor(request),
      appId,
      id,
      query.cursor as string | undefined,
    );
  });
  for (const suffix of ["/checkout", "/checkout/reconcile","/stock-check"]) {
    app.post(
      root + "/requests/:reference" + suffix,
      {
        bodyLimit: 4096,
        schema: {
          params: {
            ...params,
            required: [...params.required, "reference"],
            properties: {
              ...params.properties,
              reference: { type: "string", pattern: "^[a-f0-9]{32}$" },
            },
          },
        },
      },
      (request) => {
        const { appId, id, reference } = request.params as {
          appId: string;
          id: string;
          reference: string;
        };
        if(suffix==="/stock-check")return service.sellerStockCheck(actor(request),appId,id,reference,request.body);
        return service.checkout(
          actor(request),
          appId,
          id,
          reference,
          request.body,
          suffix.endsWith("/reconcile"),
        );
      },
    );
  }
  for(const suffix of ["/availability","/availability/observe"]) {
    app.post(root+"/products/:productId"+suffix,{
      bodyLimit:4096,schema:{params:{...params,required:[...params.required,"productId"],
        properties:{...params.properties,productId:{type:"string",pattern:"^[1-9][0-9]{0,31}$"}}}},
    },request=>{
      const {appId,id,productId}=request.params as {appId:string;id:string;productId:string};
      return service.availability(actor(request),appId,id,productId,request.body,suffix.endsWith("/observe"));
    });
  }
}
