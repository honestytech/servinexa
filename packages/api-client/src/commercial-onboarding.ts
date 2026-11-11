import type {
  CommercialAcceptance,
  CommercialAcceptanceRequest,
  CommercialActivation,
  CommercialActivationRequest,
  CommercialOffer,
  CommercialOfferRequest,
  CommercialOnboardingStatus,
  CommercialProfile,
  CommercialProfileChange,
} from "@servinexa/contracts";
import type { JsonApi } from "./api.js";

export class CommercialOnboardingApi {
  constructor(private readonly api: JsonApi) {}
  configuration() {
    return this.api.request<{
      configured: boolean;
      collection_enabled: false;
    }>("/commercial/config");
  }
  #root(tenant: string) {
    return `/commercial/tenants/${encodeURIComponent(tenant)}`;
  }
  status(tenant: string, offset = 0) {
    return this.api.request<CommercialOnboardingStatus>(
      `${this.#root(tenant)}?offset=${offset}`,
    );
  }
  configure(tenant: string, source: CommercialProfileChange) {
    return this.api.request<CommercialProfile>(
      this.#root(tenant) + "/profile",
      source,
    );
  }
  offer(tenant: string, id: string) {
    return this.api.request<{
      offer: CommercialOffer;
      acceptance: CommercialAcceptance | null;
    }>(this.#root(tenant) + "/offers/" + encodeURIComponent(id));
  }
  publishOffer(tenant: string, source: CommercialOfferRequest) {
    return this.api.request<CommercialOffer>(
      this.#root(tenant) + "/offers",
      source,
    );
  }
  accept(tenant: string, source: CommercialAcceptanceRequest) {
    return this.api.request<CommercialAcceptance>(
      this.#root(tenant) + "/acceptances",
      source,
    );
  }
  activate(tenant: string, source: CommercialActivationRequest) {
    return this.api.request<CommercialActivation>(
      this.#root(tenant) + "/activations",
      source,
    );
  }
  reconcile(tenant: string, id: string) {
    return this.api.request<CommercialActivation>(
      this.#root(tenant) +
        "/activations/" +
        encodeURIComponent(id) +
        "/reconcile",
      {},
    );
  }
}
