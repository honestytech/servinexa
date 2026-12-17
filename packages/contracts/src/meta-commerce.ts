export interface MetaCommerceRequest {
  seller_stock_check?: { checked_at: number };
  checkout?: import("./commerce-checkout.js").CommerceCheckoutView;
  reference: string;
  received_at: number;
  status: "request_received";
  catalog_id: string;
  text?: string;
  phone?: string;
  bsuid?: string;
  items: {
    retailer_id: string;
    quantity: number;
    submitted_price: string;
    currency: string;
  }[];
}
export interface MetaCommerceRequestPage {
  items: MetaCommerceRequest[];
  next_cursor: string | null;
}
export interface MetaCommerceStatus {
  availability_configured?: boolean;
  checkout_configured?: boolean;
  configured: boolean;
  has_requests: boolean;
  catalog_id: string | null;
  accepts_order_requests: boolean;
}
export interface MetaCommerceCatalogPage {
  products: {
    id: string;
    retailerId: string;
    name: string;
    price: string;
    currency: string;
    availability: string;
    stock_update?: MetaStockUpdate;
  }[];
  hasMore: boolean;
  after?: string;
}
export interface MetaStockUpdate {
  revision: number;
  operation_id: string;
  availability: "in stock" | "out of stock";
  state: "accepted" | "not_sent" | "unknown";
  observed_availability?: string;
  observed_at?: number;
}
export interface MetaStockUpdateInput {
  request_id: string;
  expected_revision: number;
  retailer_id: string;
  expected_availability: string;
  availability: MetaStockUpdate["availability"];
  confirmProviderCalls: true;
}
