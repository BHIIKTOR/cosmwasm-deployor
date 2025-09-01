import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";

/**
 * Individual contract configuration interface
 * This matches the structure of contract config files like rujira_ghost_vault.json
 */
export interface IndividualContractConfig {
  admin?: string;
  label?: string;
  init?: any;
  dependencies?: string[];
  uploadOnly?: boolean;
  wasmPath?: string;
  gasPrice?: string;
  gasLimit?: number;
  [key: string]: any; // Allow additional properties
}

/**
 * Enhanced contract config that includes uploadOnly and other flags from individual config files
 */
export interface EnhancedContractConfig {
  name: string;
  wasmFile: string;
  initMsg: any;
  label?: string;
  admin?: string;
  dependencies?: string[];
  uploadOnly?: boolean;
  wasmPath?: string;
  gasPrice?: string;
  gasLimit?: number;
  [key: string]: any;
}

/**
 * Configuration loading result
 */
export interface ConfigLoadResult {
  success: boolean;
  config?: EnhancedContractConfig;
  error?: string;
  warnings?: string[];
}

/**
 * Universal contract config loader
 * Reads individual contract config files and extracts deployment flags
 */
export class UniversalConfigLoader {
  private configCache = new Map<string, IndividualContractConfig>();
  
  constructor(private defaultConfigPath: string = "./configs") {}

  /**
   * Load individual contract configuration from JSON file
   */
  async loadContractConfig(
    contractName: string,
    configPath?: string
  ): Promise<ConfigLoadResult> {
    const resolvedConfigPath = configPath || this.defaultConfigPath;
    const configFile = join(resolvedConfigPath, `${contractName}.json`);
    
    // Check cache first
    const cacheKey = `${resolvedConfigPath}/${contractName}`;
    if (this.configCache.has(cacheKey)) {
      const cachedConfig = this.configCache.get(cacheKey)!;
      return { success: true, config: this.buildEnhancedConfig(contractName, cachedConfig) };
    }

    if (!existsSync(configFile)) {
      return {
        success: false,
        error: `Config file not found: ${configFile}`
      };
    }

    try {
      const configContent = await readFile(configFile, 'utf-8');
      const rawConfig: IndividualContractConfig = JSON.parse(configContent);
      
      // Cache the loaded config
      this.configCache.set(cacheKey, rawConfig);
      
      const enhancedConfig = this.buildEnhancedConfig(contractName, rawConfig);
      
      return {
        success: true,
        config: enhancedConfig,
        warnings: this.validateConfig(enhancedConfig)
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: `Failed to load config for ${contractName}: ${errorMessage}`
      };
    }
  }

  /**
   * Build enhanced config from individual contract config
   */
  private buildEnhancedConfig(
    contractName: string, 
    rawConfig: IndividualContractConfig
  ): EnhancedContractConfig {
    return {
      name: contractName,
      wasmFile: `${contractName}.wasm`,
      initMsg: rawConfig.init || {},
      label: rawConfig.label || contractName,
      admin: rawConfig.admin,
      dependencies: rawConfig.dependencies || [],
      uploadOnly: rawConfig.uploadOnly || false,
      wasmPath: rawConfig.wasmPath,
      gasPrice: rawConfig.gasPrice,
      gasLimit: rawConfig.gasLimit,
      ...rawConfig // Include any additional properties
    };
  }

  /**
   * Validate enhanced config and return warnings
   */
  private validateConfig(config: EnhancedContractConfig): string[] {
    const warnings: string[] = [];

    // Check for uploadOnly contracts without init disabled
    if (config.uploadOnly && config.initMsg && Object.keys(config.initMsg).length > 0) {
      warnings.push(
        `Contract ${config.name} has uploadOnly=true but still has initMsg. ` +
        `Consider setting "init": false in the config.`
      );
    }

    // Check for non-uploadOnly contracts without proper init message
    if (!config.uploadOnly && (!config.initMsg || Object.keys(config.initMsg).length === 0)) {
      warnings.push(
        `Contract ${config.name} is not uploadOnly but has no initMsg. ` +
        `This may cause instantiation to fail.`
      );
    }

    return warnings;
  }

  /**
   * Load multiple contract configurations in batch
   */
  async loadMultipleConfigs(
    contractNames: string[], 
    configPath?: string
  ): Promise<Map<string, ConfigLoadResult>> {
    const results = new Map<string, ConfigLoadResult>();

    for (const contractName of contractNames) {
      const result = await this.loadContractConfig(contractName, configPath);
      results.set(contractName, result);
    }

    return results;
  }

  /**
   * Check if a contract has uploadOnly flag set
   */
  async isUploadOnly(contractName: string, configPath?: string): Promise<boolean> {
    const result = await this.loadContractConfig(contractName, configPath);
    return result.success ? (result.config?.uploadOnly || false) : false;
  }

  /**
   * Get deployment options for a contract based on its individual config
   */
  async getDeploymentOptionsForContract(
    contractName: string,
    configPath?: string,
    baseOptions: any = {}
  ): Promise<{
    uploadOnly?: boolean;
    gasPrice?: string;
    gasLimit?: number;
    [key: string]: any;
  }> {
    const result = await this.loadContractConfig(contractName, configPath);
    
    if (!result.success || !result.config) {
      return baseOptions;
    }

    return {
      ...baseOptions,
      uploadOnly: result.config.uploadOnly,
      gasPrice: result.config.gasPrice || baseOptions.gasPrice,
      gasLimit: result.config.gasLimit || baseOptions.gasLimit
    };
  }

  /**
   * Clear the configuration cache
   */
  clearCache(): void {
    this.configCache.clear();
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { size: number; keys: string[] } {
    return {
      size: this.configCache.size,
      keys: Array.from(this.configCache.keys())
    };
  }
}

/**
 * Create a universal config loader instance
 */
export function createConfigLoader(defaultConfigPath?: string): UniversalConfigLoader {
  return new UniversalConfigLoader(defaultConfigPath);
}

/**
 * Utility function to check if a contract should be upload-only
 */
export async function shouldBeUploadOnly(
  contractName: string,
  configPath?: string
): Promise<boolean> {
  const loader = createConfigLoader(configPath);
  return await loader.isUploadOnly(contractName);
}

/**
 * Utility function to load enhanced config for a single contract
 */
export async function loadEnhancedContractConfig(
  contractName: string,
  configPath?: string
): Promise<ConfigLoadResult> {
  const loader = createConfigLoader(configPath);
  return await loader.loadContractConfig(contractName, configPath);
}
