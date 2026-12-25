import type { HttpMethod, GateVerdict, JsonValue, VaultSnapshot } from "../engine/types";
import { containsUnmaskedPii } from "../engine/piiScrubber";

export interface AmplifyRuntimeStatus {
  mode: "amplify-cloud" | "local-edge-sandbox";
  configured: boolean;
  region?: string;
  endpointHost?: string;
  authStatus: "anonymous-local" | "signed-in" | "guest-ready";
  userEmail?: string;
  note: string;
}

export interface CognitoActionResult {
  ok: boolean;
  needsConfirmation?: boolean;
  message: string;
}

interface AmplifyContractSnapshotRecord {
  id?: string;
  workspaceSlug?: string;
  title?: string;
  endpointSignature?: string;
  httpMethod?: string | null;
  severityScore?: number;
  gateVerdict?: string | null;
  breakingCount?: number;
  warningCount?: number;
  safeAdditiveCount?: number;
  piiScrubbedCount?: number;
  piiVerified?: boolean;
  baselineSchemaJson?: string;
  observedSchemaJson?: string;
  maskedBaselineJson?: string;
  maskedObservedJson?: string;
  diffEntriesJson?: string;
  replayRulesJson?: string | null;
  workerDurationMs?: number | null;
  createdAt?: string;
}

interface AmplifyDataClientLike {
  models?: {
    ContractSnapshot?: {
      create: (
        input: Record<string, unknown>
      ) => Promise<{ data?: AmplifyContractSnapshotRecord; errors?: Array<{ message?: string }> }>;
      list: () => Promise<{
        data?: AmplifyContractSnapshotRecord[];
        errors?: Array<{ message?: string }>;
      }>;
      delete: (input: { id: string }) => Promise<{ errors?: Array<{ message?: string }> }>;
    };
  };
}

let cachedStatus: AmplifyRuntimeStatus | null = null;
let amplifyConfigured = false;
let cloudMeta: { region?: string; endpointHost?: string } = {};

async function resolveSignedInUser(): Promise<{ signedIn: boolean; email?: string }> {
  if (!amplifyConfigured) return { signedIn: false };
  try {
    const { getCurrentUser, fetchUserAttributes } = await import("aws-amplify/auth");
    const user = await getCurrentUser();
    let email = user.signInDetails?.loginId ?? user.username;
    try {
      const attrs = await fetchUserAttributes();
      if (attrs.email) email = attrs.email;
    } catch {
      // Attribute fetch optional if loginId already available
    }
    return { signedIn: true, email };
  } catch {
    return { signedIn: false };
  }
}

export function resetAmplifyRuntimeCache(resetConfiguration = false): void {
  cachedStatus = null;
  if (resetConfiguration) {
    amplifyConfigured = false;
    cloudMeta = {};
  }
}

/**
 * Probes for runtime amplify_outputs.json generated into `public/` via
 * `npx ampx sandbox --outputs-out-dir public` or `npx ampx pipeline-deploy --outputs-out-dir public`.
 * Never throws or blocks offline / local-only sessions (Ship Gate safe).
 */
export async function detectAmplifyRuntime(
  forceRefresh = false
): Promise<AmplifyRuntimeStatus> {
  if (cachedStatus && !forceRefresh) return cachedStatus;

  if (!amplifyConfigured) {
    try {
      const res = await fetch("./amplify_outputs.json", {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (res.ok) {
        const outputs = (await res.json()) as Record<string, unknown>;
        if (outputs && typeof outputs === "object" && ("data" in outputs || "auth" in outputs)) {
          try {
            const { Amplify } = await import("aws-amplify");
            Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0]);
            amplifyConfigured = true;
            const dataObj = outputs.data as Record<string, unknown> | undefined;
            const urlStr = typeof dataObj?.url === "string" ? dataObj.url : undefined;
            cloudMeta = {
              region: typeof dataObj?.aws_region === "string" ? dataObj.aws_region : "us-east-1",
              endpointHost: urlStr ? new URL(urlStr).host : undefined,
            };
          } catch {
            // Fall through cleanly to local sandbox mode
          }
        }
      }
    } catch {
      // Expected in local preview / offline demo mode before `npx ampx sandbox --outputs-out-dir public`
    }
  }

  if (amplifyConfigured) {
    const auth = await resolveSignedInUser();
    cachedStatus = {
      mode: "amplify-cloud",
      configured: true,
      region: cloudMeta.region,
      endpointHost: cloudMeta.endpointHost,
      authStatus: auth.signedIn ? "signed-in" : "guest-ready",
      userEmail: auth.email,
      note: auth.signedIn
        ? `Signed in as ${auth.email ?? "Cognito user"}. AppSync + DynamoDB team vault sync active.`
        : "Connected to live AWS Amplify Gen 2 backend. Sign in with Cognito to sync masked snapshots across devices.",
    };
    return cachedStatus;
  }

  cachedStatus = {
    mode: "local-edge-sandbox",
    configured: false,
    authStatus: "anonymous-local",
    note: "Local-Only IndexedDB Sandbox (no cloud backend attached). Deploy with `npx ampx sandbox --outputs-out-dir public` or Amplify Hosting to enable Cognito + AppSync sync.",
  };
  return cachedStatus;
}

export async function signInWithCognito(
  email: string,
  password: string
): Promise<CognitoActionResult> {
  if (!amplifyConfigured) {
    return {
      ok: false,
      message:
        "Amplify Gen 2 backend is not attached in local sandbox mode. Run `npx ampx sandbox --outputs-out-dir public` or deploy via Amplify Hosting first.",
    };
  }
  try {
    const { signIn } = await import("aws-amplify/auth");
    const result = await signIn({ username: email.trim(), password });
    resetAmplifyRuntimeCache();
    if (result.isSignedIn) {
      return { ok: true, message: `Signed in as ${email.trim()}. Cloud Vault sync enabled.` };
    }
    if (result.nextStep?.signInStep === "CONFIRM_SIGN_UP") {
      return {
        ok: false,
        needsConfirmation: true,
        message: "Account requires email verification code before sign-in.",
      };
    }
    return {
      ok: false,
      message: `Additional sign-in step required: ${result.nextStep?.signInStep ?? "UNKNOWN"}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Cognito sign-in failed",
    };
  }
}

export async function signUpWithCognito(
  email: string,
  password: string
): Promise<CognitoActionResult> {
  if (!amplifyConfigured) {
    return {
      ok: false,
      message:
        "Amplify Gen 2 backend is not attached in local sandbox mode. Run `npx ampx sandbox --outputs-out-dir public` or deploy via Amplify Hosting first.",
    };
  }
  try {
    const { signUp } = await import("aws-amplify/auth");
    const result = await signUp({
      username: email.trim(),
      password,
      options: {
        userAttributes: {
          email: email.trim(),
        },
      },
    });
    if (result.isSignUpComplete) {
      return { ok: true, message: "Account created. You can now sign in." };
    }
    return {
      ok: true,
      needsConfirmation: true,
      message: "Verification code sent to your email. Enter the code to confirm your account.",
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Cognito sign-up failed",
    };
  }
}

export async function confirmCognitoSignUp(
  email: string,
  confirmationCode: string
): Promise<CognitoActionResult> {
  if (!amplifyConfigured) {
    return {
      ok: false,
      message: "Amplify Gen 2 backend is not attached in local sandbox mode.",
    };
  }
  try {
    const { confirmSignUp } = await import("aws-amplify/auth");
    await confirmSignUp({
      username: email.trim(),
      confirmationCode: confirmationCode.trim(),
    });
    return {
      ok: true,
      message: "Email verified with Cognito. Sign in now to activate Cloud Vault sync.",
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Verification code confirmation failed",
    };
  }
}

export async function signOutCognito(): Promise<CognitoActionResult> {
  if (!amplifyConfigured) {
    return { ok: true, message: "Already in local-only mode." };
  }
  try {
    const { signOut } = await import("aws-amplify/auth");
    await signOut();
    resetAmplifyRuntimeCache();
    return { ok: true, message: "Signed out from AWS Cognito. Returned to local guest mode." };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Sign-out failed",
    };
  }
}

function assertCleanPayloadForCloud(snapshot: VaultSnapshot): string | null {
  try {
    const baseParsed = JSON.parse(snapshot.maskedBaselineJson) as JsonValue;
    const obsParsed = JSON.parse(snapshot.maskedObservedJson) as JsonValue;
    if (containsUnmaskedPii(baseParsed) || containsUnmaskedPii(obsParsed)) {
      return "Zero-Knowledge Guard blocked cloud upload: unmasked PII detected in snapshot payloads.";
    }
    return null;
  } catch {
    return "Zero-Knowledge Guard blocked cloud upload: snapshot JSON could not be verified.";
  }
}

export async function syncSnapshotToAmplifyCloud(
  snapshot: VaultSnapshot
): Promise<{ synced: boolean; remoteId?: string; reason?: string }> {
  const piiFailure = assertCleanPayloadForCloud(snapshot);
  if (piiFailure) {
    return { synced: false, reason: piiFailure };
  }
  if (!amplifyConfigured) {
    return { synced: false, reason: "Amplify cloud outputs not present in local sandbox mode" };
  }
  const auth = await resolveSignedInUser();
  if (!auth.signedIn) {
    return {
      synced: false,
      reason: "Sign in with AWS Cognito to sync snapshots to Amplify Data (saved locally in IndexedDB).",
    };
  }
  try {
    const { generateClient } = await import("aws-amplify/data");
    const client = generateClient() as unknown as AmplifyDataClientLike;
    if (!client.models?.ContractSnapshot) {
      return { synced: false, reason: "ContractSnapshot model unavailable" };
    }
    const created = await client.models.ContractSnapshot.create({
      workspaceSlug: snapshot.workspaceSlug,
      title: snapshot.title,
      endpointSignature: snapshot.endpointSignature,
      httpMethod: snapshot.httpMethod,
      severityScore: snapshot.severityScore,
      gateVerdict: snapshot.gateVerdict,
      breakingCount: snapshot.breakingCount,
      warningCount: snapshot.warningCount,
      safeAdditiveCount: snapshot.safeAdditiveCount,
      piiScrubbedCount: snapshot.piiScrubbedCount,
      piiVerified: true,
      baselineSchemaJson: snapshot.baselineSchemaJson,
      observedSchemaJson: snapshot.observedSchemaJson,
      maskedBaselineJson: snapshot.maskedBaselineJson,
      maskedObservedJson: snapshot.maskedObservedJson,
      diffEntriesJson: snapshot.diffEntriesJson || "[]",
      replayRulesJson: snapshot.replayRulesJson || "[]",
      workerDurationMs: snapshot.workerDurationMs,
      isPublicShowcase: false,
    });
    if (created.errors && created.errors.length > 0) {
      return {
        synced: false,
        reason: created.errors[0]?.message ?? "Amplify Data create returned GraphQL error",
      };
    }
    return { synced: true, remoteId: created.data?.id };
  } catch (err) {
    return {
      synced: false,
      reason: err instanceof Error ? err.message : "Amplify cloud sync skipped",
    };
  }
}

export async function listAmplifyCloudSnapshots(): Promise<VaultSnapshot[]> {
  if (!amplifyConfigured) return [];
  const auth = await resolveSignedInUser();
  if (!auth.signedIn) return [];

  try {
    const { generateClient } = await import("aws-amplify/data");
    const client = generateClient() as unknown as AmplifyDataClientLike;
    if (!client.models?.ContractSnapshot?.list) return [];
    const res = await client.models.ContractSnapshot.list();
    const rows = res.data ?? [];
    return rows
      .filter((r): r is AmplifyContractSnapshotRecord & { id: string } => typeof r.id === "string")
      .map((r) => {
        let diffCount = 0;
        const diffJson = r.diffEntriesJson ?? "[]";
        try {
          const parsedDiff = JSON.parse(diffJson);
          if (Array.isArray(parsedDiff)) diffCount = parsedDiff.length;
        } catch {
          diffCount = 0;
        }
        return {
          id: `cloud-${r.id}`,
          remoteId: r.id,
          workspaceSlug: r.workspaceSlug ?? "default-workspace",
          title: r.title ?? "Cloud Contract Snapshot",
          endpointSignature: r.endpointSignature ?? "/",
          httpMethod: (r.httpMethod as HttpMethod) ?? "POST",
          severityScore: r.severityScore ?? 0,
          gateVerdict: (r.gateVerdict as GateVerdict) ?? "PASS",
          breakingCount: r.breakingCount ?? 0,
          warningCount: r.warningCount ?? 0,
          safeAdditiveCount: r.safeAdditiveCount ?? 0,
          piiScrubbedCount: r.piiScrubbedCount ?? 0,
          piiVerified: Boolean(r.piiVerified),
          maskedBaselineJson: r.maskedBaselineJson ?? "{}",
          maskedObservedJson: r.maskedObservedJson ?? "{}",
          baselineSchemaJson: r.baselineSchemaJson ?? "{}",
          observedSchemaJson: r.observedSchemaJson ?? "{}",
          diffEntriesJson: diffJson,
          replayRulesJson: r.replayRulesJson ?? "[]",
          diffCount,
          workerDurationMs: r.workerDurationMs ?? 0,
          storageTier: "amplify-cloud" as const,
          createdAt: r.createdAt ?? new Date().toISOString(),
        };
      });
  } catch {
    return [];
  }
}

export async function deleteAmplifyCloudSnapshot(
  remoteId: string
): Promise<{ deleted: boolean; reason?: string }> {
  if (!amplifyConfigured || !remoteId) {
    return {
      deleted: false,
      reason: "Amplify Cloud backend is not attached; remote snapshot could not be deleted.",
    };
  }
  const auth = await resolveSignedInUser();
  if (!auth.signedIn) {
    return {
      deleted: false,
      reason: "Not signed in to AWS Cognito; sign in to delete remote cloud snapshots.",
    };
  }

  try {
    const { generateClient } = await import("aws-amplify/data");
    const client = generateClient() as unknown as AmplifyDataClientLike;
    if (!client.models?.ContractSnapshot?.delete) {
      return { deleted: false, reason: "ContractSnapshot delete mutation unavailable." };
    }
    const res = await client.models.ContractSnapshot.delete({ id: remoteId });
    if (res.errors && res.errors.length > 0) {
      return {
        deleted: false,
        reason: res.errors[0]?.message ?? "Amplify Cloud GraphQL delete error.",
      };
    }
    return { deleted: true };
  } catch (err) {
    return {
      deleted: false,
      reason: err instanceof Error ? err.message : "Cloud delete failed",
    };
  }
}
