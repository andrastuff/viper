import api from "@/services/apiClient";
import { handleApiError } from "@/utils/handleApiError";
import { GetAllPayload, GetAllResponse } from "@/components/masterTable/types/apiResponses";
import { Knowledge as DataTypes } from "@/app/types/knowledge.type";

export async function gets(params: GetAllPayload): Promise<GetAllResponse> {
  try {
    const query = new URLSearchParams();

    if (params.page) query.append("page", params.page.toString());
    if (params.limit) query.append("limit", params.limit.toString());
    if (params.sort) query.append("sort", params.sort);
    if (params.order) query.append("order", params.order);
    if (params.search) query.append("search", params.search);
    if (params.status) query.append("status", params.status);
    if (params.fields) query.append("fields", encodeURIComponent(params.fields).replace(/%2C/g, ","));
    if (params.intent_id) query.append("intent_id", params.intent_id);
    if (params.from_date) query.append("from_date", params.from_date.toString());
    if (params.to_date) query.append("to_date", params.to_date.toString());

    const response = await api.get(`/knowledge?${query.toString()}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function get(id: string): Promise<{ success: boolean; data: DataTypes; message?: string }> {
  try {
    const response = await api.get(`/knowledge/${id}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function create(data: any): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.post(`/knowledge`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function update(id: string, data: any): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.put(`/knowledge/${id}`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function deleteRow(id: string): Promise<{ success: boolean; message?: string }> {
  try {
    await api.delete(`/knowledge/${id}`);
    return { success: true };
  } catch (error: any) {
    return handleApiError(error);
  }
}

export interface PreviewSourcePayload {
  type: "web" | "pdf" | "docx" | "text";
  url?: string;
  content?: string;
  base64?: string;
  mode?: "single" | "crawl";
  maxPages?: number;
  maxDepth?: number;
}

export interface PreviewSourceResult {
  success: boolean;
  data?: { content: string; wordCount: number; charCount: number };
  message?: string;
}

export async function previewSource(payload: PreviewSourcePayload): Promise<PreviewSourceResult> {
  try {
    const response = await api.post(`/knowledge/preview-source`, payload);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function getMissingEmbeddings(intentId?: string): Promise<{ success: boolean; data?: any[]; message?: string }> {
  try {
    const query = intentId ? `?intent_id=${intentId}` : "";
    const response = await api.get(`/knowledge/missing-embeddings${query}`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function reingest(id: string): Promise<{ success: boolean; message?: string }> {
  try {
    const response = await api.post(`/knowledge/${id}/reingest`);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}

export async function createSource(data: {
  knowledgeId: string;
  type: "url" | "pdf" | "docx" | "text";
  url?: string;
  content?: string;
}): Promise<{ success: boolean; message?: string; data?: any }> {
  try {
    const response = await api.post(`/knowledge/knowledge-source`, data);
    return response.data;
  } catch (error: any) {
    return handleApiError(error);
  }
}
