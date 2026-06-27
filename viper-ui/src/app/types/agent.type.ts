export type Agent = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  customPrompt?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  memoryEnabled?: boolean;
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
