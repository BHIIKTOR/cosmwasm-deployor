/**
 * Legacy Deployment Manager (Refactored)
 * 
 * This module has been refactored to use the new core deployment system
 * while maintaining backward compatibility with existing code.
 */

import type { UploadResult, InstantiateResult } from "@cosmjs/cosmwasm-stargate";
import {
  type WalletInfo,
  type StorageConfig,
  type ValidationResult,
  DeploymentPhase,
  CoreDeploymentEngine,
  createDeploymentEngine,
  getStorageManager
} from "./core/index.js";

/**
 * Contract deployment configuration (backward compatibility)
 */
export interface ContractDeploymentConfig {
  name: string;
  wasmFile: string;
  wasmPath?: string; // Optional custom path, defaults to artifacts/{wasmFile}
  label?: string;
  admin?: string;
  initMsg: any;
  dependencies?: string[]; // List of contracts this depends on
  gasLimit?: number;
}

/**
 * Deployment options (backward compatibility)
 */
export interface DeploymentOptions {
  storageConfig: StorageConfig;
  skipExisting?: boolean; // Skip contracts already deployed
  forceRedeploy?: boolean; // Force redeploy even if exists
  uploadOnly?: boolean; // Only upload, don't instantiate
  instantiateOnly?: boolean; // Only instantiate uploaded contracts
  dryRun?: boolean;
}

/**
 * Deployment result for a single contract (backward compatibility)
 */
export interface ContractDeploymentResult {
  name: string;
  wasmFile: string;
  phase: DeploymentPhase;
  codeId?: number;
  address?: string;
  uploadTxHash?: string;
  instantiateTxHash?: string;
  error?: string;
  skipped?: boolean;
}

/**
 * Batch deployment result (backward compatibility)
 */
export interface BatchDeploymentResult {
  success: boolean;
  results: ContractDeploymentResult[];
  summary: {
    total: number;
    uploaded: number;
    instantiated: number;
    skipped: number;
    failed: number;
  };
}

/**
 * Legacy deployment manager class (refactored to use core engine)
 */
export class DeploymentManager {
  private coreEngine: CoreDeploymentEngine;
  private gasPrice: string;
  private defaultGasLimit: number;

  constructor(
    walletInfo: WalletInfo,
    gasPrice = "auto",
    defaultGasLimit = 2000000
  ) {
    this.coreEngine = createDeploymentEngine(walletInfo, gasPrice, defaultGasLimit);
    this.gasPrice = gasPrice;
    this.defaultGasLimit = defaultGasLimit;
  }

  /**
   * Convert legacy config to core config
   */
  private mapLegacyConfigToCore(config: ContractDeploymentConfig): import('./core/index.js').ContractConfig {
    return {
      name: config.name,
      wasmFile: config.wasmFile,
      wasmPath: config.wasmPath,
      label: config.label,
      admin: config.admin,
      initMsg: config.initMsg,
      gasLimit: config.gasLimit
    };
  }

  /**
   * Convert legacy options to core options
   */
  private mapLegacyOptionsToCore(options: DeploymentOptions): import('./core/index.js').DeploymentOptions {
    return {
      storageConfig: options.storageConfig,
      skipExisting: options.skipExisting,
      forceRedeploy: options.forceRedeploy,
      uploadOnly: options.uploadOnly,
      instantiateOnly: options.instantiateOnly,
      dryRun: options.dryRun,
      continueOnError: false, // Legacy doesn't have this option
      gasPrice: this.gasPrice
    };
  }

  /**
   * Convert core result to legacy result
   */
  private mapCoreResultToLegacy(result: import('./core/index.js').ContractDeploymentResult): ContractDeploymentResult {
    return {
      name: result.name,
      wasmFile: result.wasmFile,
      phase: result.phase,
      codeId: result.codeId,
      address: result.address,
      uploadTxHash: result.uploadTxHash,
      instantiateTxHash: result.instantiateTxHash,
      error: result.error,
      skipped: result.skipped
    };
  }

  /**
   * Upload contract code (Phase 1: UPLOADED)
   */
  async uploadContract(
    config: ContractDeploymentConfig,
    options: DeploymentOptions
  ): Promise<ContractDeploymentResult> {
    const storageManager = getStorageManager(options.storageConfig);
    
    // Check if already uploaded and handle skipExisting
    if (options.skipExisting || !options.forceRedeploy) {
      const existingPhase = await storageManager.getContractPhase(config.wasmFile);
      
      if (existingPhase && !options.forceRedeploy) {
        if (options.skipExisting) {
          console.log(`⏭️  Contract ${config.name} already uploaded, skipping`);
          const codeId = await storageManager.getContractCodeId(config.wasmFile);
          return {
            name: config.name,
            wasmFile: config.wasmFile,
            phase: existingPhase,
            codeId: codeId || undefined,
            skipped: true
          };
        }
        
        if (existingPhase === DeploymentPhase.UPLOADED) {
          const codeId = await storageManager.getContractCodeId(config.wasmFile);
          return {
            name: config.name,
            wasmFile: config.wasmFile,
            phase: existingPhase,
            codeId: codeId || undefined,
            skipped: true
          };
        }
      }
    }

    // Use core engine for actual deployment
    const coreConfig = this.mapLegacyConfigToCore(config);
    const coreOptions = this.mapLegacyOptionsToCore({ ...options, uploadOnly: true });
    
    const result = await this.coreEngine.deployContract(coreConfig, coreOptions);
    
    // Store result in storage
    if (!result.error) {
      await storageManager.storeDeploymentResult(result);
    }
    
    return this.mapCoreResultToLegacy(result);
  }

  /**
   * Instantiate contract (Phase 2: INSTANTIATED)
   */
  async instantiateContract(
    config: ContractDeploymentConfig,
    options: DeploymentOptions
  ): Promise<ContractDeploymentResult> {
    const storageManager = getStorageManager(options.storageConfig);
    
    // Check current phase
    const currentPhase = await storageManager.getContractPhase(config.wasmFile);

    if (!currentPhase) {
      return {
        name: config.name,
        wasmFile: config.wasmFile,
        phase: DeploymentPhase.UPLOADED,
        error: `Contract ${config.name} not found. Must upload first.`
      };
    }

    if (currentPhase === DeploymentPhase.INSTANTIATED && !options.forceRedeploy) {
      if (options.skipExisting) {
        const address = await storageManager.getContractAddress(config.wasmFile);
        console.log(`⏭️  Contract ${config.name} already instantiated, skipping`);
        return {
          name: config.name,
          wasmFile: config.wasmFile,
          phase: currentPhase,
          address: address || undefined,
          skipped: true
        };
      }
    }

    if (currentPhase !== DeploymentPhase.UPLOADED) {
      return {
        name: config.name,
        wasmFile: config.wasmFile,
        phase: currentPhase,
        error: `Contract ${config.name} is in phase ${currentPhase}, expected ${DeploymentPhase.UPLOADED}`
      };
    }

    // Get code_id from storage
    const codeId = await storageManager.getContractCodeId(config.wasmFile);
    if (!codeId) {
      return {
        name: config.name,
        wasmFile: config.wasmFile,
        phase: DeploymentPhase.UPLOADED,
        error: `No code_id found for ${config.name}`
      };
    }

    // Use core engine with instantiate-only mode
    const coreConfig = this.mapLegacyConfigToCore(config);
    const coreOptions = this.mapLegacyOptionsToCore({ ...options, instantiateOnly: false });
    
    // Since we need to skip upload phase, we'll use full deployment but the core engine
    // will handle checking existing uploads
    const result = await this.coreEngine.deployContract(coreConfig, coreOptions);
    
    // Store result in storage
    if (!result.error && result.phase === DeploymentPhase.INSTANTIATED) {
      await storageManager.updateToInstantiated(
        config.wasmFile,
        result.address!,
        result.instantiateTxHash!,
        config.initMsg
      );
    }
    
    return this.mapCoreResultToLegacy(result);
  }

  /**
   * Deploy contract (upload + instantiate)
   */
  async deployContract(
    config: ContractDeploymentConfig,
    options: DeploymentOptions
  ): Promise<ContractDeploymentResult> {
    // Use core engine directly for full deployment
    const coreConfig = this.mapLegacyConfigToCore(config);
    const coreOptions = this.mapLegacyOptionsToCore(options);
    
    const result = await this.coreEngine.deployContract(coreConfig, coreOptions);
    
    // Store result in storage
    const storageManager = getStorageManager(options.storageConfig);
    if (!result.error) {
      await storageManager.storeDeploymentResult(result);
    }
    
    return this.mapCoreResultToLegacy(result);
  }

  /**
   * Batch deploy multiple contracts
   */
  async deployContracts(
    configs: ContractDeploymentConfig[],
    options: DeploymentOptions
  ): Promise<BatchDeploymentResult> {
    // Convert all configs to core format
    const coreConfigs = configs.map(config => this.mapLegacyConfigToCore(config));
    const coreOptions = this.mapLegacyOptionsToCore(options);
    
    const result = await this.coreEngine.deployContracts(coreConfigs, coreOptions);
    
    // Store results in storage
    const storageManager = getStorageManager(options.storageConfig);
    for (const deployResult of result.results) {
      if (!deployResult.error) {
        await storageManager.storeDeploymentResult(deployResult);
      }
    }
    
    return {
      success: result.success,
      results: result.results.map(r => this.mapCoreResultToLegacy(r)),
      summary: result.summary
    };
  }

  /**
   * Clean deployment data for specific contracts
   */
  async cleanDeployment(
    options: DeploymentOptions,
    cleanOptions: {
      contractNames?: string[];
      phase?: DeploymentPhase;
      all?: boolean;
    } = {}
  ): Promise<void> {
    const storageManager = getStorageManager(options.storageConfig);
    await storageManager.cleanContracts(cleanOptions);
  }

  /**
   * Get deployment status for all contracts
   */
  async getDeploymentStatus(options: DeploymentOptions): Promise<ContractDeploymentResult[]> {
    const storageManager = getStorageManager(options.storageConfig);
    const contracts = await storageManager.listAllContracts();

    return contracts.map(contract => ({
      name: contract.contractName,
      wasmFile: contract.wasmFile,
      phase: contract.phase,
      codeId: contract.codeId,
      address: contract.address
    }));
  }
}

/**
 * Utility function to create deployment manager
 */
export async function createDeploymentManager(
  walletInfo: WalletInfo,
  gasPrice = "auto",
  defaultGasLimit = 2000000
): Promise<DeploymentManager> {
  return new DeploymentManager(walletInfo, gasPrice, defaultGasLimit);
}

/**
 * Utility function to validate deployment config
 */
export function validateDeploymentConfig(config: ContractDeploymentConfig): string[] {
  const errors: string[] = [];

  if (!config.name || config.name.trim() === '') {
    errors.push('Contract name is required');
  }

  if (!config.wasmFile || config.wasmFile.trim() === '') {
    errors.push('WASM file is required');
  }

  if (!config.wasmFile.endsWith('.wasm')) {
    errors.push('WASM file must have .wasm extension');
  }

  if (!config.initMsg) {
    errors.push('Init message is required');
  }

  return errors;
}

/**
 * Utility function to validate batch deployment configs
 */
export function validateBatchDeploymentConfigs(configs: ContractDeploymentConfig[]): {
  valid: boolean;
  errors: { [contractName: string]: string[] };
} {
  const errors: { [contractName: string]: string[] } = {};
  let valid = true;

  for (const config of configs) {
    const configErrors = validateDeploymentConfig(config);
    if (configErrors.length > 0) {
      errors[config.name || 'unnamed'] = configErrors;
      valid = false;
    }
  }

  return { valid, errors };
}
