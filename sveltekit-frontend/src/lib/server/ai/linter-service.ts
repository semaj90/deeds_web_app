import { exec as execCallback } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import { existsSync } from 'fs';

const exec = promisify(execCallback);

export interface VerificationResult {
	success: boolean;
	hasErrors: boolean;
	errorCount: number;
	output: string;
	error?: string;
}

/**
 * LinterService — Verification backend for the Agentic Repair Loop.
 * 
 * Provides production-grade validation for Svelte and TypeScript files
 * using svelte-check and tsc.
 */
export class LinterService {
	/**
	 * Run svelte-check on a specific file.
	 * 
	 * @param filePath - Path to the file (absolute or relative to workspace root)
	 * @param options - Analysis depth options
	 */
	static async verifySvelteFile(
		filePath: string,
		options: { checkFull?: boolean; timeoutMs?: number } = {}
	): Promise<VerificationResult> {
		const basename = path.basename(filePath);
		const timeout = options.timeoutMs ?? 45000;
		const cwd = process.cwd();

		// The command is a constant: filePath can come from a model, so it must never reach the shell.
		// Output is filtered by file name here instead of piping through grep.
		const needle = basename.toLowerCase();
		const select = (combined: string) =>
			options.checkFull
				? combined
				: combined
						.split('\n')
						.filter((line) => line.toLowerCase().includes(needle))
						.join('\n');
		const report = (combined: string, failed: boolean): VerificationResult => {
			const selected = select(combined);
			const lower = selected.toLowerCase();
			const hasErrors = lower.includes(needle) && lower.includes('error');
			const errorCount = (selected.match(/ERROR:/gi) || []).length;
			return {
				success: !hasErrors && !(failed && options.checkFull),
				hasErrors,
				errorCount,
				output: selected.slice(0, 5000) // Truncate but keep context
			};
		};

		try {
			const { stdout, stderr } = await exec('npx svelte-check --threshold error', {
				cwd,
				timeout,
				maxBuffer: 32 * 1024 * 1024,
				env: { ...process.env, NO_COLOR: '1' }
			});
			return report(stdout + stderr, false);
		} catch (err: any) {
			// A numeric exit code with output means the check ran and found errors.
			// A timeout, overflow or launch failure is not a verification result.
			if (typeof err.code === 'number' && !err.killed && err.stdout) {
				return report(String(err.stdout) + String(err.stderr || ''), true);
			}
			return {
				success: false,
				hasErrors: true,
				errorCount: 1,
				output: '',
				error: err.message
			};
		}
	}

	/**
	 * Run tsc type-check on a TypeScript file.
	 */
	static async verifyTypes(filePath: string): Promise<VerificationResult> {
		if (!filePath.endsWith('.ts') && !filePath.endsWith('.js')) {
			return { success: true, hasErrors: false, errorCount: 0, output: 'Not a TS/JS file' };
		}

		try {
			// Note: tsc --noEmit doesn't support auditing a single file while respecting tsconfig easily.
			// We run svelte-check which includes tsc for .ts files in a Svelte project.
			return this.verifySvelteFile(filePath);
		} catch (err: any) {
			return { success: false, hasErrors: true, errorCount: 1, output: '', error: err.message };
		}
	}
}
