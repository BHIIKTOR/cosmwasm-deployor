import { readFile } from "fs/promises";
import { existsSync } from "fs";

export interface ChecksumEntry {
  checksum: string;
  filename: string;
}

/**
 * Parse checksums.txt file and return a map of filename -> checksum
 */
export async function loadChecksums(checksumsPath: string): Promise<Map<string, string>> {
  if (!existsSync(checksumsPath)) {
    throw new Error(`❌ Checksums file not found: ${checksumsPath}`);
  }

  try {
    const content = await readFile(checksumsPath, 'utf-8');
    const checksumMap = new Map<string, string>();

    const lines = content.trim().split('\n').filter(line => line.trim());
    
    for (const line of lines) {
      // Format: checksum  filename
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2) {
        const checksum = parts[0];
        const filename = parts[parts.length - 1]; // Take last part as filename
        checksumMap.set(filename, checksum);
      }
    }

    console.log(`✅ Loaded ${checksumMap.size} checksums from ${checksumsPath}`);
    return checksumMap;
  } catch (error) {
    throw new Error(`❌ Failed to load checksums from ${checksumsPath}: ${error}`);
  }
}

/**
 * Get checksum for a specific WASM file
 */
export function getChecksum(checksumMap: Map<string, string>, wasmFile: string): string {
  const checksum = checksumMap.get(wasmFile);
  if (!checksum) {
    throw new Error(`❌ Checksum not found for: ${wasmFile}`);
  }
  return checksum;
}

/**
 * Validate that a checksum is a valid hex string
 */
export function validateChecksum(checksum: string): boolean {
  // Should be 64 character hex string (SHA256)
  return /^[a-fA-F0-9]{64}$/.test(checksum);
}
