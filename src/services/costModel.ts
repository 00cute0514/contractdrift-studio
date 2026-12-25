export interface FreeTierEstimateInput {
  monthlySessions: number;
  avgPayloadKb: number;
  savedSnapshotsPerMonth: number;
  activeTeamMembers: number;
}

export interface FreeTierLineItem {
  service: string;
  usageDisplay: string;
  freeAllowance: string;
  utilizationPct: number;
  estimatedCostUsd: number;
}

export interface FreeTierEstimateResult {
  items: FreeTierLineItem[];
  totalMonthlyUsd: number;
  marginalCostPer1kSessionsUsd: number;
  fitsFreeTier: boolean;
}

/**
 * Computes deterministic AWS Amplify Free Tier (Basic Plan + Gen 2 Always-Free Allowances)
 * operational cost. Heavy compute (schema inference, AST diff, PII scrubbing, codegen, replay)
 * runs 100% client-side in WebWorkers -> $0.00 Lambda / Bedrock / server compute cost.
 */
export function estimateAmplifyFreeTierCost(
  input: FreeTierEstimateInput
): FreeTierEstimateResult {
  // Static SPA bundle transferred once per session (gzipped ~0.18 MB)
  const appTransferGb = (input.monthlySessions * 0.18) / 1024;
  const hostingAllowanceGb = 15; // Amplify Hosting Free Tier: 15 GB served/month
  const hostingOverGb = Math.max(0, appTransferGb - hostingAllowanceGb);
  const hostingCost = hostingOverGb * 0.15;

  // AppSync / Amplify Data API calls: only saved snapshots + vault list fetches (not per-keystroke!)
  const dataOps = input.savedSnapshotsPerMonth * 4 + input.monthlySessions * 1;
  const dataAllowanceOps = 250_000; // AppSync Free Tier: 250,000 query/mutation operations/month
  const dataOverMillion = Math.max(0, dataOps - dataAllowanceOps) / 1_000_000;
  const dataCost = dataOverMillion * 4.0;

  // DynamoDB / Amplify DB storage (masked snapshots only)
  const storageGb = (input.savedSnapshotsPerMonth * input.avgPayloadKb * 2.5) / (1024 * 1024);
  const storageAllowanceGb = 25; // DynamoDB Always Free: 25 GB
  const storageCost = Math.max(0, storageGb - storageAllowanceGb) * 0.25;

  // Cognito MAUs (Amplify Auth): 10,000 MAUs Always Free (Essentials)
  const authAllowanceMau = 10_000;
  const authCost = Math.max(0, input.activeTeamMembers - authAllowanceMau) * 0.015;

  // Edge WebWorker Compute (JSON Schema Inference + PII Scrub + AST Diff + Replay)
  const computeCost = 0;

  const items: FreeTierLineItem[] = [
    {
      service: "Client WebWorker Engine (Compute)",
      usageDisplay: `${input.monthlySessions.toLocaleString()} local runs`,
      freeAllowance: "Unlimited (Browser Edge)",
      utilizationPct: 0,
      estimatedCostUsd: computeCost,
    },
    {
      service: "AWS Amplify Hosting (CDN Transfer)",
      usageDisplay: `${appTransferGb.toFixed(2)} GB / mo`,
      freeAllowance: "15.00 GB / mo",
      utilizationPct: Math.min(100, Number(((appTransferGb / hostingAllowanceGb) * 100).toFixed(1))),
      estimatedCostUsd: Number(hostingCost.toFixed(2)),
    },
    {
      service: "AWS Amplify Data (AppSync / Data API)",
      usageDisplay: `${dataOps.toLocaleString()} ops / mo`,
      freeAllowance: "250,000 ops / mo",
      utilizationPct: Math.min(100, Number(((dataOps / dataAllowanceOps) * 100).toFixed(1))),
      estimatedCostUsd: Number(dataCost.toFixed(2)),
    },
    {
      service: "Amplify Vault Storage (Masked JSON)",
      usageDisplay: `${(storageGb * 1024).toFixed(2)} MB`,
      freeAllowance: "25,600 MB (25 GB)",
      utilizationPct: Math.min(100, Number(((storageGb / storageAllowanceGb) * 100).toFixed(2))),
      estimatedCostUsd: Number(storageCost.toFixed(2)),
    },
    {
      service: "AWS Amplify Auth (Cognito MAUs)",
      usageDisplay: `${input.activeTeamMembers.toLocaleString()} MAUs`,
      freeAllowance: "10,000 MAUs",
      utilizationPct: Math.min(100, Number(((input.activeTeamMembers / authAllowanceMau) * 100).toFixed(2))),
      estimatedCostUsd: Number(authCost.toFixed(2)),
    },
  ];

  const totalMonthlyUsd = Number(
    items.reduce((acc, it) => acc + it.estimatedCostUsd, 0).toFixed(2)
  );
  const marginalCostPer1kSessionsUsd =
    input.monthlySessions > 0
      ? Number(((totalMonthlyUsd / input.monthlySessions) * 1000).toFixed(2))
      : 0;

  return {
    items,
    totalMonthlyUsd,
    marginalCostPer1kSessionsUsd,
    fitsFreeTier: totalMonthlyUsd === 0,
  };
}
