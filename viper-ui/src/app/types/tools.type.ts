export type Tool = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
};

export type FilterState = {
  from_date?: Options;
  to_date?: Options;
};

type Options = {
  id?: string;
  name?: string;
}
