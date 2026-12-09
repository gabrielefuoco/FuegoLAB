export type BookStatus = "read" | "to_read";

export interface BookEditionCandidate {
  externalId?: string | null;
  isbn13?: string | null;
  title: string;
  authors: string[];
  publishedYear?: number | null;
  categories?: string[];
  description?: string | null;
  coverUrl?: string | null;
}

export interface BookItem {
  id: string;
  externalId: string | null;
  isbn13: string | null;
  title: string;
  authors: string[];
  publishedYear: number | null;
  categories: string[];
  description: string | null;
  coverUrl: string | null;
  status: BookStatus;
  rating: number | null;
  notes: string | null;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookUpsertPayload {
  mode: "add" | "update";
  bookId?: string;
  status: BookStatus;
  rating: number | null;
  readAt: string | null;
  notes: string | null;
  metadata: BookEditionCandidate;
  alternatives?: BookEditionCandidate[];
}

export interface BookUpsertResult {
  bookId: string;
  title: string;
  status: BookStatus;
  rating: number | null;
}

export interface BookDeletePayload {
  bookId: string;
  title: string;
  authors: string[];
  coverUrl?: string | null;
  reason?: string;
}

export interface BookPatchRequest {
  status?: BookStatus;
  rating?: number | null;
  readAt?: string | null;
  notes?: string | null;
}
