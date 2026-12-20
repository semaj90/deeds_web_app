// Side-effect import: must come before any module that may capture global fetch.
import { installOllamaEmbeddingGuardV1 } from './legacy-embedding-retired-v1.js';

installOllamaEmbeddingGuardV1();
