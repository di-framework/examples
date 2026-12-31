import { GeneratedValue, GenerationType, Id, IdKind, Model } from '@di-framework/repo';

export type RecordEntityType =
  /** Case identity, objective, scope, and missing information from `/intake`. */
  | 'intake'
  /** Sourced chronology and disputed dates from `/timeline`. */
  | 'timeline'
  /** Prioritized factual, procedural, and legal questions from `/issues`. */
  | 'issues'
  /** Missing facts, documents, and authorities from `/gaps`. */
  | 'gaps'
  /** Issue research against inspected primary sources from `/research`. */
  | 'research'
  /** Claim and citation checks, including the limits of each check, from `/verify`. */
  | 'verify'
  /** Case research brief with sources and unresolved questions from `/brief`. */
  | 'brief'
  | 'chat'
  /** Named case conversation used to list and switch between matters. */
  | 'conversation';

export interface ConversationJson {
  label: string;
  conversationId: string;
  updatedAt: string;
}

@Model()
export class RecordEntity {
  @Id()
  @GeneratedValue({ strategy: GenerationType.Identity })
  id!: number;

  @Id({ kind: IdKind.Public })
  @GeneratedValue({ strategy: GenerationType.UUID }) // UUIDv7
  publicId!: string;

  type!: RecordEntityType;

  json!: unknown;
}
