import type { Agent } from './agent.type';
export type Capability = {
  id: string;
  agentId: string;
  name: string;
  slug: string;
  description?: string | null;
  executionType: string;
  agent?: Agent;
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
