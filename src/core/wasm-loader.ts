/**
 * Unified WASM File Loader
 *
 * This module consolidates WASM file loading logic that was duplicated across
 * deployment-manager.ts, waterfall-deploy.ts, deploy-strategy.ts, and deploy.ts
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ARTIFACTS_PATH } from "../config.js";

/**
 * WASM loading options
 */
export interface WasmLoadOptions {
  customPath?: string;
  validateWasm?: boolean;
  logLoading?: boolean;
}

/**
 * WASM loading result
 */
export interface WasmLoadResult {
  success: boolean;
  wasmBytes?: Uint8Array;
  filePath: string;
  fileSize: number;
  error?: string;
}

/**
 * Load WASM file from artifacts directory or custom path
 *
 * @param wasmFile - Name of the WASM file (e.g., "contract.wasm")
 * @param options - Loading options
 * @returns Promise resolving to WASM bytes and metadata
 */
export async function loadWasmFile(
  wasmFile: string,
  options: WasmLoadOptions = {}
): Promise<WasmLoadResult> {
  const { customPath, validateWasm = true, logLoading = true } = options;

  // Determine file path
  // const filePath = customPath ? customPath : join(ARTIFACTS_PATH, wasmFile);
  const filePath = join(ARTIFACTS_PATH, wasmFile);

  console.log('wasmFile', wasmFile);
  console.log('customPath', customPath);
  console.log('filePath', filePath);
  console.log('ARTIFACTS_PATH', ARTIFACTS_PATH);

  if (logLoading) {
    console.log(`📂 Loading WASM file: ${filePath}`);
  }

  try {
    // Read WASM file
    const wasmBuffer = await readFile(filePath);
    const wasmBytes = new Uint8Array(wasmBuffer);

    // Basic validation
    if (validateWasm && !isValidWasmFile(wasmBytes)) {
      return {
        success: false,
        filePath,
        fileSize: wasmBytes.length,
        error: "Invalid WASM file format"
      };
    }

    if (logLoading) {
      console.log(`✅ Loaded ${wasmBytes.length} bytes from ${wasmFile}`);
    }

    return {
      success: true,
      wasmBytes,
      filePath,
      fileSize: wasmBytes.length
    };

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    if (logLoading) {
      console.error(`❌ Failed to load WASM file: ${wasmFile} - ${errorMessage}`);
    }

    return {
      success: false,
      filePath,
      fileSize: 0,
      error: errorMessage
    };
  }
}

/**
 * Load multiple WASM files concurrently
 *
 * @param wasmFiles - Array of WASM file names or configurations
 * @param options - Loading options applied to all files
 * @returns Promise resolving to map of results keyed by filename
 */
export async function loadMultipleWasmFiles(
  wasmFiles: string[] | Array<{ name: string; file: string; customPath?: string }>,
  options: WasmLoadOptions = {}
): Promise<Map<string, WasmLoadResult>> {
  const results = new Map<string, WasmLoadResult>();

  // Normalize input to configuration objects
  const configs = wasmFiles.map(item =>
    typeof item === 'string'
      ? { name: item, file: item }
      : item
  );

  // Load all files concurrently
  const loadPromises = configs.map(async config => {
    const loadOptions = {
      ...options,
      customPath: config.customPath
    };

    const result = await loadWasmFile(config.file, loadOptions);
    return { name: config.name, result };
  });

  const loadResults = await Promise.all(loadPromises);

  // Build result map
  for (const { name, result } of loadResults) {
    results.set(name, result);
  }

  return results;
}

/**
 * Basic WASM file validation
 *
 * @param wasmBytes - WASM file bytes to validate
 * @returns True if bytes appear to be valid WASM format
 */
function isValidWasmFile(wasmBytes: Uint8Array): boolean {
  // Check minimum size
  if (wasmBytes.length < 8) {
    return false;
  }

  // Check WASM magic number (0x00 0x61 0x73 0x6D)
  const magicNumber = [0x00, 0x61, 0x73, 0x6D];
  for (let i = 0; i < 4; i++) {
    if (wasmBytes[i] !== magicNumber[i]) {
      return false;
    }
  }

  // Check version (should be 0x01 0x00 0x00 0x00 for WASM version 1)
  const version = [0x01, 0x00, 0x00, 0x00];
  for (let i = 0; i < 4; i++) {
    if (wasmBytes[i + 4] !== version[i]) {
      return false;
    }
  }

  return true;
}

/**
 * Get WASM file metadata without loading the full file
 *
 * @param wasmFile - Name of the WASM file
 * @param customPath - Optional custom path
 * @returns Promise resolving to file metadata
 */
export async function getWasmFileInfo(
  wasmFile: string,
  customPath?: string
): Promise<{
  exists: boolean;
  filePath: string;
  fileSize?: number;
  isValid?: boolean;
  error?: string;
}> {
  const filePath = customPath
    ? customPath
    : join(ARTIFACTS_PATH, wasmFile);

  try {
    const stats = await import('node:fs/promises').then(fs => fs.stat(filePath));

    // For large files, only read header for validation
    if (stats.size > 1024 * 1024) { // 1MB
      const buffer = Buffer.alloc(8);
      const fileHandle = await import('node:fs/promises').then(fs => fs.open(filePath, 'r'));
      await fileHandle.read(buffer, 0, 8, 0);
      await fileHandle.close();

      return {
        exists: true,
        filePath,
        fileSize: stats.size,
        isValid: isValidWasmFile(new Uint8Array(buffer))
      };
    } else {
      // For smaller files, load and validate fully
      const result = await loadWasmFile(wasmFile, {
        customPath,
        logLoading: false
      });

      return {
        exists: result.success,
        filePath,
        fileSize: result.fileSize,
        isValid: result.success,
        error: result.error
      };
    }
  } catch (error) {
    return {
      exists: false,
      filePath,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Utility to create a WASM loading cache for performance
 */
export class WasmCache {
  private cache = new Map<string, WasmLoadResult>();
  private maxSize: number;
  private maxAge: number;

  constructor(maxSize = 10, maxAge = 5 * 60 * 1000) { // 5 minutes default
    this.maxSize = maxSize;
    this.maxAge = maxAge;
  }

  /**
   * Load WASM with caching
   */
  async loadCached(
    wasmFile: string,
    options: WasmLoadOptions = {}
  ): Promise<WasmLoadResult> {
    const cacheKey = this.getCacheKey(wasmFile, options);
    const cached = this.cache.get(cacheKey);

    if (cached && this.isCacheValid(cached)) {
      if (options.logLoading) {
        console.log(`📋 Using cached WASM: ${wasmFile}`);
      }
      return cached;
    }

    // Load fresh
    const result = await loadWasmFile(wasmFile, options);

    // Cache successful results
    if (result.success) {
      this.setCached(cacheKey, result);
    }

    return result;
  }

  /**
   * Clear cache
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getStats(): {
    size: number;
    maxSize: number;
    hitRate?: number;
  } {
    return {
      size: this.cache.size,
      maxSize: this.maxSize
    };
  }

  private getCacheKey(wasmFile: string, options: WasmLoadOptions): string {
    return `${wasmFile}:${options.customPath ?? 'default'}`;
  }

  private setCached(key: string, result: WasmLoadResult): void {
    // Add timestamp for expiry
    const cachedResult = {
      ...result,
      _cached: Date.now()
    } as WasmLoadResult & { _cached: number };

    this.cache.set(key, cachedResult);

    // Evict oldest if over limit
    if (this.cache.size > this.maxSize) {
      const oldestKey = this.cache.keys().next().value;
      this.cache.delete(oldestKey);
    }
  }

  private isCacheValid(result: WasmLoadResult & { _cached?: number }): boolean {
    if (!result._cached) return false;
    return Date.now() - result._cached < this.maxAge;
  }
}

/**
 * Global WASM cache instance for reuse across modules
 */
export const globalWasmCache = new WasmCache();
