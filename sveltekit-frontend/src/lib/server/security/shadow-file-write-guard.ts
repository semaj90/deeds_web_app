import path from 'node:path';

/**
 * Keep the agent's temporary source-file writes disabled unless the operator
 * explicitly enables them in a development process. Truthy string coercion is
 * unsafe here because values such as "false" are non-empty strings.
 */
export function isShadowFileWriteEnabledV1(
	env: Record<string, string | undefined> = process.env,
): boolean {
	return env.NODE_ENV === 'development' && env.DEV_BYPASS_AUTH?.trim().toLowerCase() === 'true';
}

/** Resolve a model-supplied path while keeping writes lexically inside src/. */
export function resolveShadowSourcePathV1(root: string, filePath: string): string | null {
	if (!/^src[\\/]/i.test(filePath) || path.isAbsolute(filePath)) return null;

	const rootPath = path.resolve(root);
	const targetPath = path.resolve(rootPath, filePath);
	const relativePath = path.relative(rootPath, targetPath);
	const sourcePrefix = `src${path.sep}`;

	if (!relativePath.toLowerCase().startsWith(sourcePrefix.toLowerCase())) return null;
	if (relativePath.split(path.sep).includes('..')) return null;
	return targetPath;
}
