import api from "@/services/apiClient";

// ============================================================
// Types
// ============================================================

export type UrlValidationStatus = "idle" | "checking" | "valid" | "invalid" | "error";

export interface UrlValidationResult {
  status: UrlValidationStatus;
  statusCode: number | null;
  contentType: string | null;
  responseTimeMs: number | null;
  message: string;
}

export const IDLE_RESULT: UrlValidationResult = {
  status: "idle",
  statusCode: null,
  contentType: null,
  responseTimeMs: null,
  message: "",
};

// ============================================================
// Validator
// ============================================================

export async function validateToolUrl(
  url: string,
  method: string
): Promise<UrlValidationResult> {
  if (!url.trim()) {
    return { ...IDLE_RESULT, status: "error", message: "URL is empty" };
  }

  try {
    new URL(url);
  } catch {
    return {
      status: "invalid",
      statusCode: null,
      contentType: null,
      responseTimeMs: null,
      message: "Invalid URL format",
    };
  }

  try {
    const res = await api.post("/tool/validate-url", { url, method });
    const data = res.data;

    return {
      status: data.valid ? "valid" : "invalid",
      statusCode: data.statusCode ?? null,
      contentType: data.contentType ?? null,
      responseTimeMs: data.responseTimeMs ?? null,
      message: data.message ?? "",
    };
  } catch {
    return {
      status: "error",
      statusCode: null,
      contentType: null,
      responseTimeMs: null,
      message: "Validator service unreachable",
    };
  }
}
