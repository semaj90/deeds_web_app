export function readCapturedDocPageV1(input: {
  root: string; site: string; snapshot: string; url: string; maxBytes?: number;
}): {
  schema: string; site: string; snapshot: string; url: string; title: string;
  productVersion: string | null; sourceRevision: string; htmlSha256: string;
  manifestSha256: string; markdown: string; coordinateSpace: string;
  canonicalAuthority: false; writesPerformed: false;
};
