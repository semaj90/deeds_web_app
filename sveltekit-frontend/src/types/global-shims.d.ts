declare module '$env/dynamic/private' {
 // Minimal private env shim for dev-time imports
 export const env: { [key: string]: string | undefined };
}

declare module '$lib/schemas/evidence-upload' {
 // Minimal VideoMetadata type used by production-service-client
 export type VideoMetadata = {
 filename?: string;
 size?: number;
 durationMs?: number;
 width?: number;
 height?: number;
 [key: string]: any;
 };
}

// Also provide a root-level path shim in case some files import from 'src/lib/schemas/evidence-upload'
declare module 'src/lib/schemas/evidence-upload' {
 export type VideoMetadata = {
 filename?: string;
 size?: number;
 durationMs?: number;
 width?: number;
 height?: number;
 [key: string]: any;
 };
}


