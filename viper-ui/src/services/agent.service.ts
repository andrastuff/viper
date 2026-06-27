import api from "@/services/apiClient";
import { handleApiError } from "@/utils/handleApiError";
import { GetAllPayload, GetAllResponse } from "@/components/masterTable/types/apiResponses";

// ============================================================
// Agent API Service
// ============================================================

export async function gets(params: GetAllPayload): Promise<GetAllResponse> {
  try {
    const query = new URLSearchParams();

    if (params.page) query.append("page", params.page.toString());
    if (params.limit) query.append("limit", params.limit.toString());
    if (params.sort) query.append("sort", params.sort);
    if (params.order) query.append("order", params.order);
    if (params.search) query.append("search", params.search);
    if (params.fields) query.append("fields", encodeURIComponent(params.fields).replace(/%2C/g, ","));

    const response = await api.get(`/agent?${query.toString()}`);

    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function get(id: string): Promise<{ success: boolean; data: any; message?: string }> {
  try {
    const response = await api.get(`/agent/${id}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function update(
  id: string,
  data: any
): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.put(`/agent/${id}`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function deleteRow(id: string): Promise<{ success: boolean; message?: string }> {
  try {
    const response = await api.delete(`/agent/${id}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function create(
  data: any
): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.post(`/agent`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}