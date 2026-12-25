import type { ScenarioPreset } from "./types";

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: "stripe-webhook-currency",
    title: "Payment Webhook v2026 Currency & Key Drift",
    category: "Fintech Webhook",
    endpointSignature: "/api/webhooks/payments/invoice-paid",
    httpMethod: "WEBHOOK",
    incidentNote:
      "Upstream billing processor renamed amount_cents to amount_decimal (float dollars), stringified retry_count, and sent null for customer.tax_id during a silent rollout.",
    baseline: {
      event_id: "550e8400-e29b-41d4-a716-446655440000",
      event_type: "invoice.paid",
      created_at: "2026-12-20T09:15:00Z",
      retry_count: 0,
      currency: "USD",
      amount_cents: 4990,
      webhook_signature: "sk_test_51N9x8LmExampleSecretToken99201",
      customer: {
        id: "cus_90218",
        email: "elena.park@northstar-ops.example",
        phone: "+1-415-555-0194",
        tax_id: "US-94-382910",
        card_pan: "4242-4242-4242-4242",
        client_ip: "203.0.113.42",
      },
      line_items: [
        {
          sku: "PRO-SEAT-ANNUAL",
          quantity: 2,
          unit_price_cents: 2495,
        },
      ],
    },
    observed: {
      event_id: "550e8400-e29b-41d4-a716-446655440000",
      event_type: "invoice.paid",
      created_at: "2026-12-24 18:40:12",
      retry_count: "2",
      currency: "usd",
      amount_decimal: 49.9,
      webhook_signature: "sk_test_51N9x8LmExampleSecretToken99201",
      settlement_batch_id: "batch_20261224_a",
      customer: {
        id: "cus_90218",
        email: "elena.park@northstar-ops.example",
        phone: "+1-415-555-0194",
        tax_id: null,
        card_pan: "4242-4242-4242-4242",
        client_ip: "203.0.113.42",
      },
      line_items: [
        {
          sku: "PRO-SEAT-ANNUAL",
          quantity: "2",
          unit_price_cents: 2495,
        },
      ],
    },
  },
  {
    id: "checkout-split-brain",
    title: "Checkout Order Split-Brain Nullability Regression",
    category: "E-Commerce API",
    endpointSignature: "/v2/orders/confirm",
    httpMethod: "POST",
    incidentNote:
      "Mobile checkout client crashed after backend returned shipping_address as null for digital bundles and collapsed discounts array into a single object.",
    baseline: {
      order_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      status: "CONFIRMED",
      total_cents: 12900,
      expedited: true,
      buyer_email: "minjun.choi@commerce-lab.example",
      shipping_address: {
        postal_code: "06236",
        country: "KR",
      },
      discounts: [
        {
          code: "WINTER26",
          saved_cents: 1500,
        },
      ],
    },
    observed: {
      order_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
      status: "FULFILLING",
      total_cents: 12900,
      expedited: "true",
      buyer_email: "minjun.choi@commerce-lab.example",
      shipping_address: null,
      discounts: {
        code: "WINTER26",
        saved_cents: 1500,
      },
      warehouse_region: "ap-northeast-2",
    },
  },
  {
    id: "oauth-jwt-claims",
    title: "OAuth2 Identity Claims & Scope Array Drift",
    category: "Identity & Auth",
    endpointSignature: "/oauth2/v1/userinfo",
    httpMethod: "GET",
    incidentNote:
      "IdP migration renamed org_id to organization_id, changed roles from array to scalar string, and leaked an internal bearer token in debug_headers.",
    baseline: {
      sub: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      email: "sara.lindholm@platform-eng.example",
      org_id: "org_amplify_01",
      roles: ["admin", "deployer"],
      mfa_verified: true,
      issued_at: "2026-12-20T12:00:00Z",
      session_token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    },
    observed: {
      sub: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      email: "sara.lindholm@platform-eng.example",
      organization_id: "org_amplify_01",
      roles: "admin",
      mfa_verified: true,
      issued_at: "2026-12-25T02:11:44Z",
      session_token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      idp_provider: "cognito-federated",
    },
  },
  {
    id: "iot-telemetry-batch",
    title: "IoT Cold-Chain Telemetry Sensor Schema Break",
    category: "Edge Telemetry",
    endpointSignature: "/ingest/v3/telemetry/batch",
    httpMethod: "POST",
    incidentNote:
      "Firmware v4.8 switched battery_pct from integer to string, dropped gateway_ip, and wrapped device_id in a single-item array.",
    baseline: {
      fleet_id: "fleet-coldchain-seoul-04",
      recorded_at: "2026-12-22T05:30:00Z",
      device_id: "sensor-8841",
      gateway_ip: "198.51.100.24",
      battery_pct: 87,
      operator_phone: "+1-206-555-0148",
      readings: [
        {
          celsius: -18.4,
          humidity_pct: 42,
        },
      ],
    },
    observed: {
      fleet_id: "fleet-coldchain-seoul-04",
      recorded_at: "2026-12-25T05:30:00Z",
      device_id: ["sensor-8841"],
      battery_pct: "87",
      operator_phone: "+1-206-555-0148",
      firmware_version: "4.8.1",
      readings: [
        {
          celsius: -18.4,
          humidity_pct: "42",
        },
      ],
    },
  },
];
