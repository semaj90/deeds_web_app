import { defineConfig } from '@playwright/test';
import sceneConfig from './playwright.set-the-scene.config.js';

export default defineConfig({
	...sceneConfig,
	testMatch: 'gemini-privacy-avatar.spec.ts'
});
