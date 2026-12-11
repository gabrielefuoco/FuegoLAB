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
