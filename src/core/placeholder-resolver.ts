/**
 * Unified Template Placeholder Resolver
 * 
 * This module provides a centralized system for resolving all template placeholders
 * across different deployment strategies.
 */

import { join } from "path";
import { loadChecksums, getChecksum } from "../utils/checksum-reader.js";
import type { StorageConfig, WalletInfo } from "./types.js";
import { getStorageManager } from "./storage-manager.js";
import { ARTIFACTS_PATH } from "../config.js";

/**
 * Placeholder resolution context
 */
export interface PlaceholderContext {
  walletInfo: WalletInfo;
  storageConfig: StorageConfig;
  checksumMap?: Map<string, string>;
}

/**
 * Placeholder resolution result
 */
export interface PlaceholderResolutionResult {
  resolved: any;
  errors: string[];
  warnings: string[];
}

/**
 * Supported placeholder patterns
 */
export const PLACEHOLDER_PATTERNS = {
  CODE_ID: /^\{CODE_ID\.(.+\.wasm)\}$/,                   // {CODE_ID.contract_name.wasm}
  CHECKSUM: /^\{CHECKSUM\.(.+\.wasm)\}$/,                 // {CHECKSUM.contract_name.wasm}
  DEPLOYER_ADDRESS: /^\{DEPLOYER_ADDRESS\}$/,             // {DEPLOYER_ADDRESS}
  ADMIN_ADDRESS: /^\{ADMIN_ADDRESS\}$/,                   // {ADMIN_ADDRESS}
  CONTRACT_ADDRESS: /^\{([^.]+\.wasm)\}$/,                // {contract_name.wasm} - but not {PREFIX.contract_name.wasm}
} as const;

/**
 * Unified placeholder resolver class
 */
export class PlaceholderResolver {
  private context: PlaceholderContext;
  private checksumMap?: Map<string, string>;

  constructor(context: PlaceholderContext) {
    this.context = context;
    this.checksumMap = context.checksumMap;
  }

  /**
   * Load checksums if not already loaded
   */
  private async ensureChecksumsLoaded(): Promise<void> {
    if (!this.checksumMap) {
      try {
        const checksumsPath = join(ARTIFACTS_PATH, "checksums.txt");
        this.checksumMap = await loadChecksums(checksumsPath);
      } catch (error) {
        console.warn(`⚠️  Could not load checksums: ${error}`);
        this.checksumMap = new Map(); // Empty map to avoid repeated attempts
      }
    }
  }

  /**
   * Resolve a single placeholder value
   */
  async resolvePlaceholder(placeholder: string): Promise<{
    value: any;
    error?: string;
    warning?: string;
  }> {
    // Contract address placeholder: {contract_name.wasm}
    const addressMatch = placeholder.match(PLACEHOLDER_PATTERNS.CONTRACT_ADDRESS);
    if (addressMatch) {
      const contractFile = addressMatch[1];
      const contractName = contractFile.replace('.wasm', '');
      
      try {
        const storageManager = getStorageManager(this.context.storageConfig);
        const address = await storageManager.getContractAddress(contractName);
        
        if (address) {
          return { value: address };
        } else {
          return { 
            value: null,
            error: `Contract ${contractName} not deployed or address not found`
          };
        }
      } catch (error) {
        return {
          value: null,
          error: `Failed to resolve contract address for ${contractName}: ${error}`
        };
      }
    }

    // Code ID placeholder: {CODE_ID.contract_name.wasm}
    const codeIdMatch = placeholder.match(PLACEHOLDER_PATTERNS.CODE_ID);
    if (codeIdMatch) {
      const contractFile = codeIdMatch[1];
      const contractName = contractFile.replace('.wasm', '');
      
      try {
        const storageManager = getStorageManager(this.context.storageConfig);
        const codeId = await storageManager.getContractCodeId(contractName);
        
        if (codeId !== null) {
          return { value: codeId };
        } else {
          return {
            value: null,
            error: `Contract ${contractName} not uploaded or code ID not found`
          };
        }
      } catch (error) {
        return {
          value: null,
          error: `Failed to resolve code ID for ${contractName}: ${error}`
        };
      }
    }

    // Checksum placeholder: {CHECKSUM.contract_name.wasm}
    const checksumMatch = placeholder.match(PLACEHOLDER_PATTERNS.CHECKSUM);
    if (checksumMatch) {
      const contractFile = checksumMatch[1];
      
      try {
        await this.ensureChecksumsLoaded();
        
        if (this.checksumMap && this.checksumMap.has(contractFile)) {
          const checksum = getChecksum(this.checksumMap, contractFile);
          return { value: checksum };
        } else {
          return {
            value: null,
            error: `Checksum not found for ${contractFile} in checksums.txt`
          };
        }
      } catch (error) {
        return {
          value: null,
          error: `Failed to resolve checksum for ${contractFile}: ${error}`
        };
      }
    }

    // Deployer address placeholder: {DEPLOYER_ADDRESS}
    const deployerMatch = placeholder.match(PLACEHOLDER_PATTERNS.DEPLOYER_ADDRESS);
    if (deployerMatch) {
      return { value: this.context.walletInfo.address };
    }

    // Admin address placeholder: {ADMIN_ADDRESS}
    const adminMatch = placeholder.match(PLACEHOLDER_PATTERNS.ADMIN_ADDRESS);
    if (adminMatch) {
      return { value: this.context.walletInfo.address };
    }

    // No matching placeholder pattern
    return {
      value: placeholder,
      warning: `Unknown placeholder pattern: ${placeholder}`
    };
  }

  /**
   * Recursively resolve placeholders in any data structure
   */
  async resolveAll(data: any): Promise<PlaceholderResolutionResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    const resolveRecursive = async (obj: any): Promise<any> => {
      if (typeof obj === 'string') {
        // Check if this is a placeholder
        const isPlaceholder = Object.values(PLACEHOLDER_PATTERNS)
          .some(pattern => pattern.test(obj));

        if (isPlaceholder) {
          const result = await this.resolvePlaceholder(obj);
          if (result.error) {
            errors.push(result.error);
          }
          if (result.warning) {
            warnings.push(result.warning);
          }
          return result.value;
        }
        return obj;
      }

      if (Array.isArray(obj)) {
        const resolved = [];
        for (const item of obj) {
          resolved.push(await resolveRecursive(item));
        }
        return resolved;
      }

      if (typeof obj === 'object' && obj !== null) {
        const resolved: any = {};
        for (const [key, value] of Object.entries(obj)) {
          resolved[key] = await resolveRecursive(value);
        }
        return resolved;
      }

      return obj;
    };

    const resolved = await resolveRecursive(data);

    return {
      resolved,
      errors,
      warnings
    };
  }

  /**
   * Update context (useful for changing storage config or wallet info)
   */
  updateContext(newContext: Partial<PlaceholderContext>): void {
    this.context = { ...this.context, ...newContext };
  }

  /**
   * Get placeholder patterns for validation
   */
  static getPlaceholderPatterns(): Record<string, RegExp> {
    return { ...PLACEHOLDER_PATTERNS };
  }

  /**
   * Check if a string contains any placeholders
   */
  static containsPlaceholders(data: any): boolean {
    if (typeof data === 'string') {
      return Object.values(PLACEHOLDER_PATTERNS)
        .some(pattern => pattern.test(data));
    }

    if (Array.isArray(data)) {
      return data.some(item => PlaceholderResolver.containsPlaceholders(item));
    }

    if (typeof data === 'object' && data !== null) {
      return Object.values(data)
        .some(value => PlaceholderResolver.containsPlaceholders(value));
    }

    return false;
  }

  /**
   * Extract all placeholders from data structure
   */
  static extractPlaceholders(data: any): string[] {
    const placeholders: string[] = [];

    const extractRecursive = (obj: any): void => {
      if (typeof obj === 'string') {
        const isPlaceholder = Object.values(PLACEHOLDER_PATTERNS)
          .some(pattern => pattern.test(obj));
        
        if (isPlaceholder && !placeholders.includes(obj)) {
          placeholders.push(obj);
        }
      } else if (Array.isArray(obj)) {
        obj.forEach(extractRecursive);
      } else if (typeof obj === 'object' && obj !== null) {
        Object.values(obj).forEach(extractRecursive);
      }
    };

    extractRecursive(data);
    return placeholders;
  }
}

/**
 * Factory function to create a placeholder resolver
 */
export function createPlaceholderResolver(context: PlaceholderContext): PlaceholderResolver {
  return new PlaceholderResolver(context);
}

/**
 * Utility function to resolve placeholders in init message
 */
export async function resolveInitMsgPlaceholders(
  initMsg: any,
  context: PlaceholderContext
): Promise<{
  initMsg: any;
  errors: string[];
  warnings: string[];
}> {
  const resolver = createPlaceholderResolver(context);
  const result = await resolver.resolveAll(initMsg);

  return {
    initMsg: result.resolved,
    errors: result.errors,
    warnings: result.warnings
  };
}

/**
 * Batch resolve placeholders for multiple init messages
 */
export async function batchResolveInitMsgPlaceholders(
  initMsgs: { [contractName: string]: any },
  context: PlaceholderContext
): Promise<{
  initMsgs: { [contractName: string]: any };
  errors: { [contractName: string]: string[] };
  warnings: { [contractName: string]: string[] };
}> {
  const resolver = createPlaceholderResolver(context);
  const resolvedInitMsgs: { [contractName: string]: any } = {};
  const errors: { [contractName: string]: string[] } = {};
  const warnings: { [contractName: string]: string[] } = {};

  for (const [contractName, initMsg] of Object.entries(initMsgs)) {
    const result = await resolver.resolveAll(initMsg);
    resolvedInitMsgs[contractName] = result.resolved;
    
    if (result.errors.length > 0) {
      errors[contractName] = result.errors;
    }
    
    if (result.warnings.length > 0) {
      warnings[contractName] = result.warnings;
    }
  }

  return {
    initMsgs: resolvedInitMsgs,
    errors,
    warnings
  };
}

/**
 * Validate that all placeholders in data can be resolved
 */
export async function validatePlaceholders(
  data: any,
  context: PlaceholderContext
): Promise<{
  valid: boolean;
  errors: string[];
  warnings: string[];
  placeholders: string[];
}> {
  const placeholders = PlaceholderResolver.extractPlaceholders(data);
  const resolver = createPlaceholderResolver(context);
  const errors: string[] = [];
  const warnings: string[] = [];

  // Test resolution of each placeholder
  for (const placeholder of placeholders) {
    const result = await resolver.resolvePlaceholder(placeholder);
    if (result.error) {
      errors.push(result.error);
    }
    if (result.warning) {
      warnings.push(result.warning);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    placeholders
  };
}
