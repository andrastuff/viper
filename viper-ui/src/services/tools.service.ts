import api from "@/services/apiClient";
import { handleApiError } from "@/utils/handleApiError";
import { GetAllPayload, GetAllResponse } from "@/components/masterTable/types/apiResponses";
import { Tool as DataTypes } from "@/app/types/tools.type";

export async function gets(params: GetAllPayload): Promise<GetAllResponse> {
  try {
    const query = new URLSearchParams();

    if (params.page) query.append("page", params.page.toString());
    if (params.limit) query.append("limit", params.limit.toString());
    if (params.sort) query.append("sort", params.sort);
    if (params.order) query.append("order", params.order);
    if (params.search) query.append("search", params.search);
    if (params.status) query.append("status", params.status);
    if (params.fields) query.append("fields", encodeURIComponent(params.fields).replace(/%2C/g, ','));

    if (params.intent_id) query.append("intent_id", params.intent_id);
    if (params.from_date) query.append("from_date", params.from_date.toString());
    if (params.to_date) query.append("to_date", params.to_date.toString());

    const response = await api.get(`/tool?${query.toString()}`);

    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function get(id: string): Promise<{ success: boolean; data: DataTypes; message?: string }> {
  try {
    const response = await api.get(`/tool/${id}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function update(id: string, data: any): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.patch(`/tool/${id}`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error, 201);
  }
}

export async function deleteRow(id: string): Promise<{ success: boolean; message?: string }> {
  try {
    await api.delete(`/tool/${id}`);
    return { success: true };
  } catch (error: any) {
    return handleApiError(error);
  }
}

// export async function bulkDelete(ids: string[]) {
//   try {
//     const response = await api.post(`/tool/bulk-delete`, { ids });
//     return response.data;
//   } catch (error: any) {
//     return handleApiError(error);
//   }
// }

export async function create(data: any): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.post(`/tool`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}
