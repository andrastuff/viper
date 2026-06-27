export type GetAllPayload = {
  id?: string;
  page?: number;
  limit?: number;
  search?: string;
  sort?: string;
  order?: "ASC" | "DESC";
  fields?: string;
  status?: string;
  
  intent_id?: string;
  agent_id?: string;
  start_time?: any;
  end_time?: any;
  from_date?: any;
  to_date?: any;
  date?: any;
  type?: string;
  category?: string;
  custom_date?: any;
}

export type GetAllResponse = {
  success: boolean;
  message: string;
  data: any[];
  columns: string[];
  attributes: string[];
  meta: Meta;
}

export type Meta = {
  totalItems: number;
  totalPages: number;
  currentPage: number;
  perPage: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}
