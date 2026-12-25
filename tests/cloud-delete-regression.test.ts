import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultSnapshot } from "../src/engine/types";

const mockRemoteStore = new Map<string, Record<string, unknown>>();
let shouldFailDelete = false;
let mockSignedIn = true;

vi.mock("aws-amplify", () => ({
  Amplify: {
    configure: vi.fn(),
  },
}));

vi.mock("aws-amplify/auth", () => ({
  getCurrentUser: vi.fn(async () => {
    if (!mockSignedIn) throw new Error("Not authenticated");
    return {
      username: "user-1",
      signInDetails: { loginId: "engineer@company.example" },
    };
  }),
  fetchUserAttributes: vi.fn(async () => ({
    email: "engineer@company.example",
  })),
  signIn: vi.fn(async () => {
    mockSignedIn = true;
    return { isSignedIn: true };
  }),
  signOut: vi.fn(async () => {
    mockSignedIn = false;
  }),
}));

vi.mock("aws-amplify/data", () => ({
  generateClient: vi.fn(() => ({
    models: {
      ContractSnapshot: {
        create: vi.fn(async (input: Record<string, unknown>) => {
          const id = `remote-${mockRemoteStore.size + 1}`;
          const rec = { ...input, id, createdAt: new Date().toISOString() };
          mockRemoteStore.set(id, rec);
          return { data: rec };
        }),
        list: vi.fn(async () => ({
          data: Array.from(mockRemoteStore.values()),
        })),
        delete: vi.fn(async ({ id }: { id: string }) => {
          if (shouldFailDelete) {
            return {
              errors: [{ message: "AppSync GraphQL delete rejected (simulated transient error)" }],
            };
          }
          mockRemoteStore.delete(id);
          return { data: { id } };
        }),
      },
    },
  })),
}));

import {
  detectAmplifyRuntime,
  resetAmplifyRuntimeCache,
} from "../src/services/amplifyBridge";
import {
  deleteVaultSnapshot,
  listVaultSnapshots,
  saveVaultSnapshot,
} from "../src/services/vaultAdapter";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("P1-03 Regression: Amplify Cloud Delete Failure Propagation & Local Retention", () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    mockRemoteStore.clear();
    shouldFailDelete = false;
    mockSignedIn = true;
    resetAmplifyRuntimeCache(true);

    Object.defineProperty(globalThis, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });

    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          version: "1",
          auth: { user_pool_id: "us-east-1_mockpool" },
          data: {
            url: "https://mock.appsync-api.us-east-1.amazonaws.com/graphql",
            aws_region: "us-east-1",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    ) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage !== undefined) {
      Object.defineProperty(globalThis, "localStorage", {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
    }
    resetAmplifyRuntimeCache(true);
  });

  it("preserves local snapshot and propagates error when remote Amplify delete returns GraphQL errors, then deletes cleanly on retry", async () => {
    const rt = await detectAmplifyRuntime(true);
    expect(rt.mode).toBe("amplify-cloud");
    expect(rt.authStatus).toBe("signed-in");

    const snap: VaultSnapshot = {
      id: "local-snap-1",
      workspaceSlug: "default-workspace",
      title: "Cloud Delete Regression Snapshot",
      endpointSignature: "/api/v1/orders",
      httpMethod: "POST",
      severityScore: 48,
      gateVerdict: "BLOCK_CI",
      breakingCount: 2,
      warningCount: 0,
      safeAdditiveCount: 0,
      piiScrubbedCount: 1,
      piiVerified: true,
      maskedBaselineJson: JSON.stringify({ amount_cents: 4990 }),
      maskedObservedJson: JSON.stringify({ amount_decimal: 49.9 }),
      baselineSchemaJson: "{}",
      observedSchemaJson: "{}",
      diffEntriesJson: "[]",
      replayRulesJson: "[]",
      diffCount: 0,
      workerDurationMs: 1.2,
      storageTier: "amplify-cloud",
      createdAt: new Date().toISOString(),
    };

    const saveRes = await saveVaultSnapshot(snap);
    expect(saveRes.blockedReason).toBeUndefined();
    expect(saveRes.cloudSynced).toBe(true);
    expect(saveRes.saved.remoteId).toBe("remote-1");

    // 1) Simulate GraphQL delete error: MUST return deleted=false AND preserve local + remote record
    shouldFailDelete = true;
    const failedDel = await deleteVaultSnapshot(saveRes.saved.id, saveRes.saved.remoteId);
    expect(failedDel.deleted).toBe(false);
    expect(failedDel.cloudDeleted).toBe(false);
    expect(failedDel.error).toContain("AppSync GraphQL delete rejected");

    // Local fallback MUST still retain the record for retry
    const rawLocal = JSON.parse(
      localStorage.getItem("contractdrift_studio_snapshots_v1") ?? "[]"
    ) as VaultSnapshot[];
    expect(rawLocal.length).toBe(1);
    expect(rawLocal[0].id).toBe("local-snap-1");
    expect(mockRemoteStore.size).toBe(1);

    const listedAfterFail = await listVaultSnapshots();
    expect(listedAfterFail.length).toBe(1);

    // 2) Clear simulated error and retry delete: MUST succeed and remove both remote and local
    shouldFailDelete = false;
    const retryDel = await deleteVaultSnapshot(saveRes.saved.id, saveRes.saved.remoteId);
    expect(retryDel.deleted).toBe(true);
    expect(retryDel.cloudDeleted).toBe(true);
    expect(retryDel.error).toBeUndefined();

    const rawLocalAfter = JSON.parse(
      localStorage.getItem("contractdrift_studio_snapshots_v1") ?? "[]"
    ) as VaultSnapshot[];
    expect(rawLocalAfter.length).toBe(0);
    expect(mockRemoteStore.size).toBe(0);
    expect((await listVaultSnapshots()).length).toBe(0);
  });
});
