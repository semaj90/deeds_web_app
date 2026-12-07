/** Resolve stored one-based inclusive line anchors only when stored chunk text equals current raw bytes. */
export function resolveExactChunkByteSpanV1(input) {
	if (!Number.isSafeInteger(input.lineStart) || !Number.isSafeInteger(input.lineEnd)
		|| input.lineStart < 1 || input.lineEnd < input.lineStart || !input.chunkContent) return null;
	const starts = [0];
	for (let i = 0; i < input.sourceBytes.length; i += 1) {
		if (input.sourceBytes[i] === 0x0a) starts.push(i + 1);
	}
	const start = starts[input.lineStart - 1];
	const nextLineStart = starts[input.lineEnd];
	if (start === undefined || input.lineEnd > starts.length) return null;
	const end = nextLineStart ?? input.sourceBytes.length;
	// Preserve the stored LF/CRLF convention exactly; never normalize line endings.
	const lineContentEnd = end > start && input.sourceBytes[end - 1] === 0x0a
		? end - (end - 1 > start && input.sourceBytes[end - 2] === 0x0d ? 2 : 1)
		: end;
	const expected = Buffer.from(input.chunkContent, 'utf8');
	const equals = (candidateEnd) => candidateEnd - start === expected.byteLength
		&& Buffer.from(input.sourceBytes.subarray(start, candidateEnd)).equals(expected);
	if (equals(lineContentEnd)) return { unit: 'bytes', start, end: lineContentEnd };
	if (equals(end)) return { unit: 'bytes', start, end };
	return null;
}
