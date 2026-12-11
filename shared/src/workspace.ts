/** Un file o una cartella dentro il workspace di un agente. */
export interface WorkspaceEntryDto {
  name: string;
  /** Percorso relativo alla radice del workspace: è quello che si passa all'API. */
  path: string;
  type: "file" | "dir";
  size: number;
  modifiedAt: string;
}

export interface WorkspaceListingDto {
  /** Cartella richiesta, relativa alla radice (`""` = radice). */
  path: string;
  entries: WorkspaceEntryDto[];
}

/**
 * Spazio occupato dal workspace di un agente. È **solo una cifra** da mostrare: non
 * esiste una quota, quindi nessun `limit`, nessuna soglia, nessuna barra (ticket 149).
 */
export interface WorkspaceUsageDto {
  bytes: number;
  /** Megabyte arrotondati a un decimale: la cifra del pannello. */
  mb: number;
  files: number;
  /** true se il conteggio si è fermato prima della fine (workspace enorme). */
  partial: boolean;
}
