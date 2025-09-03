/**
 * Unified Storage Manager
 * 
 * This module provides a unified interface to the existing individual storage system
 * while maintaining backward compatibility and bridging type differences.
 */

import {
  type IndividualContractStorage as LegacyContractStorage,
  type StorageConfig as LegacyStorageConfig,
  type ContractSummary as LegacyContractSummary,
  DeploymentPhase as LegacyDeploymentPhase,
  loadContractStorage as legacyLoadStorage,
  saveContractStorage as legacySaveStorage,
  createUploadedContract as legacyCreateUploaded,
  updateToInstantiated as legacyUpdateInstantiated,
  listAllContracts as legacyListContracts,
  getContract as legacyGetContract,
  deleteContract as legacyDeleteContract,
  getContractPhase as legacyGetPhase,
  getContractAddress as legacyGetAddress,
  getContractCodeId as legacyGetCodeId,
  cleanContracts as legacyCleanContracts,
  getStorageSummary as legacyGetSummary
} from "../individual-storage.js";

import type {
  StorageConfig,
  ContractStorage,
  DeploymentPhase,
  ContractDeploymentResult
} from "./types.js";
import { DeploymentPhase as CoreDeploymentPhase } from "./types.js";

/**
 * Unified storage manager class that bridges core types with legacy storage
 */
export class UnifiedStorageManager {
  private config: LegacyStorageConfig;

  constructor(config: StorageConfig) {
    // Map core StorageConfig to legacy StorageConfig
    this.config = {
      baseDir: config.baseDir || "./deployed",
      network: config.network,
      isDryRun: false // Can be extended later if needed
    };
  }

  /**
   * Convert legacy deployment phase to core deployment phase
   */
  private mapLegacyPhaseToCore(legacyPhase: LegacyDeploymentPhase): DeploymentPhase {
    switch (legacyPhase) {
      case LegacyDeploymentPhase.UPLOADED:
        return CoreDeploymentPhase.UPLOADED;
      case LegacyDeploymentPhase.INSTANTIATED:
        return CoreDeploymentPhase.INSTANTIATED;
      default:
        return CoreDeploymentPhase.UPLOADED;
    }
  }

  /**
   * Convert core deployment phase to legacy deployment phase
   */
  private mapCorePhaseToLegacy(corePhase: DeploymentPhase): LegacyDeploymentPhase {
    switch (corePhase) {
      case CoreDeploymentPhase.UPLOADED:
        return LegacyDeploymentPhase.UPLOADED;
      case CoreDeploymentPhase.INSTANTIATED:
        return LegacyDeploymentPhase.INSTANTIATED;
      default:
        return LegacyDeploymentPhase.UPLOADED;
    }
  }

  /**
   * Convert legacy contract storage to core contract storage
   */
  private mapLegacyToCore(legacy: LegacyContractStorage): ContractStorage {
    return {
      contractName: legacy.name,
      wasmFile: legacy.wasmFile,
      phase: this.mapLegacyPhaseToCore(legacy.phase),
      codeId: legacy.codeId,
      address: legacy.address,
      uploadTxHash: legacy.uploadTxHash,
      instantiateTxHash: legacy.instantiateTxHash,
      uploadedAt: legacy.uploadedAt,
      instantiatedAt: legacy.instantiatedAt,
      metadata: {
        label: legacy.label,
        admin: legacy.admin,
        initMsg: legacy.initMsg
      }
    };
  }

  /**
   * Convert core contract storage to legacy contract storage
   */
  private mapCoreToLegacy(core: ContractStorage): LegacyContractStorage {
    return {
      name: core.contractName,
      wasmFile: core.wasmFile,
      network: this.config.network,
      phase: this.mapCorePhaseToLegacy(core.phase),
      codeId: core.codeId,
      uploadTxHash: core.uploadTxHash,
      uploadedAt: core.uploadedAt,
      address: core.address,
      instantiateTxHash: core.instantiateTxHash,
      instantiatedAt: core.instantiatedAt,
      initMsg: core.metadata?.initMsg,
      label: core.metadata?.label,
      admin: core.metadata?.admin,
      lastUpdated: new Date().toISOString()
    };
  }

  /**
   * Load contract storage
   */
  async loadContract(contractName: string): Promise<ContractStorage | null> {
    const legacy = await legacyLoadStorage(this.config, contractName);
    return legacy ? this.mapLegacyToCore(legacy) : null;
  }

  /**
   * Save contract storage
   */
  async saveContract(contract: ContractStorage): Promise<void> {
    const legacy = this.mapCoreToLegacy(contract);
    await legacySaveStorage(this.config, legacy);
  }

  /**
   * Create new contract in uploaded phase
   */
  async createUploadedContract(
    contractName: string,
    wasmFile: string,
    codeId: number,
    uploadTxHash: string,
    options: {
      label?: string;
      admin?: string;
      wasmChecksum?: string;
    } = {}
  ): Promise<ContractStorage> {
    const legacy = await legacyCreateUploaded(
      this.config,
      contractName,
      wasmFile,
      codeId,
      uploadTxHash,
      options
    );
    
    return this.mapLegacyToCore(legacy);
  }

  /**
   * Update contract to instantiated phase
   */
  async updateToInstantiated(
    wasmFile: string,
    address: string,
    instantiateTxHash: string,
    initMsg: any
  ): Promise<ContractStorage> {
    const legacy = await legacyUpdateInstantiated(
      this.config,
      wasmFile,
      address,
      instantiateTxHash,
      initMsg
    );
    
    return this.mapLegacyToCore(legacy);
  }

  /**
   * List all contracts
   */
  async listAllContracts(): Promise<Array<{
    contractName: string;
    wasmFile: string;
    phase: DeploymentPhase;
    codeId?: number;
    address?: string;
    lastUpdated: string;
    filePath: string;
  }>> {
    const legacyContracts = await legacyListContracts(this.config);
    
    return legacyContracts.map(legacy => ({
      contractName: legacy.contractName,
      wasmFile: legacy.wasmFile,
      phase: this.mapLegacyPhaseToCore(legacy.phase),
      codeId: legacy.codeId,
      address: legacy.address,
      lastUpdated: legacy.lastUpdated,
      filePath: legacy.filePath
    }));
  }

  /**
   * Get contract by name or WASM file
   */
  async getContract(contractIdentifier: string): Promise<ContractStorage | null> {
    const legacy = await legacyGetContract(this.config, contractIdentifier);
    return legacy ? this.mapLegacyToCore(legacy) : null;
  }

  /**
   * Delete contract storage
   */
  async deleteContract(contractName: string): Promise<boolean> {
    return legacyDeleteContract(this.config, contractName);
  }

  /**
   * Get contract deployment phase
   */
  async getContractPhase(contractName: string): Promise<DeploymentPhase | null> {
    const legacyPhase = await legacyGetPhase(this.config, contractName);
    return legacyPhase ? this.mapLegacyPhaseToCore(legacyPhase) : null;
  }

  /**
   * Get contract address (instantiated contracts only)
   */
  async getContractAddress(contractName: string): Promise<string | null> {
    return legacyGetAddress(this.config, contractName);
  }

  /**
   * Get contract code ID
   */
  async getContractCodeId(contractName: string): Promise<number | null> {
    return legacyGetCodeId(this.config, contractName);
  }

  /**
   * Clean contracts
   */
  async cleanContracts(options: {
    contractName?: string;
    phase?: DeploymentPhase;
    all?: boolean;
  } = {}): Promise<void> {
    const legacyOptions = {
      contractName: options.contractName,
      phase: options.phase ? this.mapCorePhaseToLegacy(options.phase) : undefined,
      all: options.all
    };
    
    return legacyCleanContracts(this.config, legacyOptions);
  }

  /**
   * Get storage summary
   */
  async getStorageSummary(): Promise<string> {
    return legacyGetSummary(this.config);
  }

  /**
   * Update storage configuration
   */
  updateConfig(config: Partial<StorageConfig>): void {
    if (config.network) {
      this.config.network = config.network;
    }
    if (config.baseDir) {
      this.config.baseDir = config.baseDir;
    }
  }

  /**
   * Get current storage configuration
   */
  getConfig(): StorageConfig {
    return {
      network: this.config.network,
      baseDir: this.config.baseDir
    };
  }

  /**
   * Check if a contract exists
   */
  async contractExists(contractName: string): Promise<boolean> {
    const contract = await this.loadContract(contractName);
    return contract !== null;
  }

  /**
   * Check if a contract is uploaded
   */
  async isContractUploaded(contractName: string): Promise<boolean> {
    const phase = await this.getContractPhase(contractName);
    return phase === CoreDeploymentPhase.UPLOADED || phase === CoreDeploymentPhase.INSTANTIATED;
  }

  /**
   * Check if a contract is instantiated
   */
  async isContractInstantiated(contractName: string): Promise<boolean> {
    const phase = await this.getContractPhase(contractName);
    return phase === CoreDeploymentPhase.INSTANTIATED;
  }

  /**
   * Store deployment result
   * Handles both two-phase (UPLOADED -> INSTANTIATED) and single-phase (direct INSTANTIATED) deployments
   */
  async storeDeploymentResult(result: ContractDeploymentResult): Promise<void> {
    if (result.phase === CoreDeploymentPhase.UPLOADED && result.codeId && result.uploadTxHash) {
      // Create uploaded contract storage
      await this.createUploadedContract(
        result.name,
        result.wasmFile,
        result.codeId,
        result.uploadTxHash
      );
    } else if (
      result.phase === CoreDeploymentPhase.INSTANTIATED &&
      result.address &&
      result.instantiateTxHash
    ) {
      // Handle single-phase deployments: check if UPLOADED storage exists
      const existingStorage = await this.loadContract(result.name);
      
      if (!existingStorage && result.codeId) {
        // Single-phase deployment: create UPLOADED storage first, then update to INSTANTIATED
        console.log(`📦 Single-phase deployment detected for ${result.name}, creating UPLOADED storage first`);
        await this.createUploadedContract(
          result.name,
          result.wasmFile,
          result.codeId,
          result.uploadTxHash || 'unknown' // Single-phase might not have separate upload hash
        );
      }
      
      // Now update to instantiated (UPLOADED storage should exist)
      await this.updateToInstantiated(
        result.wasmFile,
        result.address,
        result.instantiateTxHash,
        {} // initMsg will be empty for now - could be enhanced later to pass actual initMsg
      );
    }
  }

  /**
   * Get deployment status for multiple contracts
   */
  async getDeploymentStatus(contractNames: string[]): Promise<Map<string, {
    exists: boolean;
    phase?: DeploymentPhase;
    codeId?: number;
    address?: string;
  }>> {
    const statusMap = new Map();
    
    for (const contractName of contractNames) {
      const contract = await this.loadContract(contractName);
      
      if (contract) {
        statusMap.set(contractName, {
          exists: true,
          phase: contract.phase,
          codeId: contract.codeId,
          address: contract.address
        });
      } else {
        statusMap.set(contractName, {
          exists: false
        });
      }
    }
    
    return statusMap;
  }

  /**
   * Filter contracts by phase
   */
  async getContractsByPhase(phase: DeploymentPhase): Promise<ContractStorage[]> {
    const allContracts = await this.listAllContracts();
    const contractsInPhase = allContracts.filter(c => c.phase === phase);
    
    const contracts: ContractStorage[] = [];
    
    for (const summary of contractsInPhase) {
      const contract = await this.loadContract(summary.contractName);
      if (contract) {
        contracts.push(contract);
      }
    }
    
    return contracts;
  }

  /**
   * Get contracts that need to be instantiated (uploaded but not instantiated)
   */
  async getContractsReadyForInstantiation(): Promise<ContractStorage[]> {
    return this.getContractsByPhase(CoreDeploymentPhase.UPLOADED);
  }

  /**
   * Get all instantiated contracts
   */
  async getInstantiatedContracts(): Promise<ContractStorage[]> {
    return this.getContractsByPhase(CoreDeploymentPhase.INSTANTIATED);
  }
}

/**
 * Factory function to create unified storage manager
 */
export function createStorageManager(config: StorageConfig): UnifiedStorageManager {
  return new UnifiedStorageManager(config);
}

/**
 * Global storage manager instances (can be used for caching)
 */
const storageManagerCache = new Map<string, UnifiedStorageManager>();

/**
 * Get or create storage manager with caching
 */
export function getStorageManager(config: StorageConfig): UnifiedStorageManager {
  const cacheKey = `${config.network}:${config.baseDir || './deployed'}`;
  
  if (!storageManagerCache.has(cacheKey)) {
    storageManagerCache.set(cacheKey, new UnifiedStorageManager(config));
  }
  
  return storageManagerCache.get(cacheKey)!;
}

/**
 * Clear storage manager cache
 */
export function clearStorageManagerCache(): void {
  storageManagerCache.clear();
}
