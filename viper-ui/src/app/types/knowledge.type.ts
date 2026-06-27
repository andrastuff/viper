export type KnowledgeType = "faq" | "article" | "policy";
export type IngestionStatus = "idle" | "processing" | "completed" | "failed";

export type Knowledge = {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  type?: KnowledgeType;
  isActive?: boolean;
  ingestionStatus?: IngestionStatus;
  lastIngestedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type FilterState = {
  from_date?: { id?: string; name?: string };
  to_date?: { id?: string; name?: string };
  type?: { id?: string; name?: string };
};
