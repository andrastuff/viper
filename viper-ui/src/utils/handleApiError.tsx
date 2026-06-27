import { alertManager } from "./alertManager";

/**
 * Handles API error responses and automatically shows alerts.
 *
 * @param error - The error object thrown by the API call.
 * @param successStatus - The expected successful status code (default: 200).
 * @param customMessage - Optional custom message to display in the alert.
 * @returns The original error object for further handling if needed.
 */
export function handleApiError(
  error: any,
  successStatus: number = 200,
  customMessage?: string
) {
  if (error.response?.status === 401) {
    if (typeof window !== "undefined") {
      document.cookie =
        "authToken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT"; // 🔹 Clear token
      window.location.href = "/auth/login"; // 🔹 Redirect to login page
    }
    return error;
  }

  // Extract message from error response
  // Error response format: { success: false, code: 415, message: "..." }
  const errorMessage =
    error?.response?.data?.message || error?.response?.data?.error ||
    error?.message ||
    customMessage ||
    "Something went wrong";

  // Only show alert if it's not a success status
  if (error?.response?.status !== successStatus && error?.status !== successStatus) {
    // Determine alert type based on status code
    let alertType: "danger" | "warning" | "info" = "danger";

    if (error?.response?.status >= 400 && error?.response?.status < 500) {
      alertType = "danger";
    } else if (error?.response?.status >= 500) {
      alertType = "danger";
    } else {
      alertType = "warning";
    }

    alertManager.addAlert(
      alertType,
      "Error",
      errorMessage
    );
  }

  return {
    success: false,
    message: errorMessage,
    error: error
  };
}
