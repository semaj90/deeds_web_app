export declare function resolveExactChunkByteSpanV1(input: {
	sourceBytes: Uint8Array;
	lineStart: number | null | undefined;
	lineEnd: number | null | undefined;
	chunkContent: string | null | undefined;
}): { unit: 'bytes'; start: number; end: number } | null;
