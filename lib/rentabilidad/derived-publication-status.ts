/** Transport metadata only. Never merge this into, re-seal or relabel a financial DTO. */
export type DerivedPublicationStatus = {
  servedRevision: string;
  currentRevision: string;
  pending: boolean;
  /** Pin of the publication actually served, NOT the current source. */
  sourceHash: string;
  phase?: string;
};

export function derivedPublicationStatus(
  servedRevision: string, currentRevision: string, sourceHash: string, currentSourceHash?: string,
): DerivedPublicationStatus {
  const pending = servedRevision !== currentRevision || currentSourceHash !== sourceHash;
  return { servedRevision, currentRevision, sourceHash, pending,
    ...(pending ? { phase: currentSourceHash === undefined ? 'CURRENT_NATIVE_BASE_PENDING' : 'DERIVED_PUBLICATION_PENDING' } : {}) };
}
