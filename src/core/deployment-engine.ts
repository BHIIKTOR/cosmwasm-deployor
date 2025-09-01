/**
 * Unified Deployment Engine
 *
 * This module consolidates core deployment operations that were duplicated across
 * deployment-manager.ts, waterfall-deploy.ts, deploy-strategy.ts, and deploy.ts
 */

import type { UploadResult, InstantiateResult } from "@cosmjs/cosmwasm-stargate";
import type {
  WalletInfo,
  ContractConfig,
  DeploymentOptions,
  ContractDeploymentResult,
  BatchDeploymentResult,
  UploadConfig,
  UploadOperationResult,
  InstantiateConfig,
  InstantiateOperationResult,
  ValidationResult,
  DeploymentSummary
} from "./types.js";
import { DeploymentPhase } from "./types.js";
import { loadWasmFile, globalWasmCache } from "./wasm-loader.js";
import { validateWalletConnection } from "./wallet-manager.js";
import { 
  createPlaceholderResolver, 
  validatePlaceholders,
  PlaceholderContext 
} from "./placeholder-resolver.js";
import { getStorageManager } from "./storage-manager.js";

/**
 * Core deployment engine class
 * Provides unified upload and instantiate operations
 */
export class CoreDeploymentEngine {
  private walletInfo: WalletInfo;
  private defaultGasPrice: string;
  private defaultGasLimit: number;

  constructor(
    walletInfo: WalletInfo,
    defaultGasPrice = "auto",
    defaultGasLimit = 2000000
  ) {
    this.walletInfo = walletInfo;
    this.defaultGasPrice = defaultGasPrice;
    this.defaultGasLimit = defaultGasLimit;
  }

  /**
   * Upload contract WASM code
   *
   * @param config - Upload configuration
   * @returns Promise resolving to upload result
   */
  async uploadContract(config: UploadConfig): Promise<UploadOperationResult> {
    try {
      console.log("📤 Uploading contract code...");

      const uploadResult: UploadResult = await this.walletInfo.client.upload(
        config.uploader,
        config.wasmBytes,
        config.gasPrice
      );

      console.log(`✅ Contract uploaded with code ID: ${uploadResult.codeId}`);
      console.log(`📝 Upload tx hash: ${uploadResult.transactionHash}`);

      return {
        success: true,
        codeId: uploadResult.codeId,
        transactionHash: uploadResult.transactionHash,
        gasUsed: uploadResult.gasUsed ? Number(uploadResult.gasUsed) : undefined
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Upload failed: ${errorMessage}`);

      return {
        success: false,
        error: errorMessage
      };
    }
  }

  /**
   * Resolve placeholders in init message
   * 
   * @param initMsg - Init message that may contain placeholders
   * @param storageConfig - Storage configuration for resolving addresses
   * @returns Promise resolving to resolved init message and any errors/warnings
   */
  async resolvePlaceholders(
    initMsg: any, 
    storageConfig: any
  ): Promise<{
    resolvedInitMsg: any;
    errors: string[];
    warnings: string[];
  }> {
    try {
      const context: PlaceholderContext = {
        walletInfo: this.walletInfo,
        storageConfig
      };

      const resolver = createPlaceholderResolver(context);
      const result = await resolver.resolveAll(initMsg);

      if (result.errors.length > 0) {
        console.log(`⚠️  Placeholder resolution errors: ${result.errors.join(', ')}`);
      }

      if (result.warnings.length > 0) {
        console.log(`⚠️  Placeholder resolution warnings: ${result.warnings.join(', ')}`);
      }

      return {
        resolvedInitMsg: result.resolved,
        errors: result.errors,
        warnings: result.warnings
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Placeholder resolution failed: ${errorMessage}`);

      return {
        resolvedInitMsg: initMsg,
        errors: [`Placeholder resolution failed: ${errorMessage}`],
        warnings: []
      };
    }
  }

  /**
   * Instantiate contract from uploaded code
   *
   * @param config - Instantiate configuration
   * @returns Promise resolving to instantiate result
   */
  async instantiateContract(config: InstantiateConfig): Promise<InstantiateOperationResult> {
    try {
      console.log(`🔨 Instantiating contract with code_id: ${config.codeId}`);
      
      console.log("📋 Init message:", JSON.stringify(config.initMsg.initMsg, null, 2));

      const instantiateResult: InstantiateResult = await this.walletInfo.client.instantiate(
        this.walletInfo.address,
        config.codeId,
        config.initMsg.initMsg,
        config.label,
        config.gasPrice,
        {
          memo: `${config.label}`,
          admin: config.admin,
          funds: config.funds
        }
      );

      console.log(`✅ Contract instantiated at: ${instantiateResult.contractAddress}`);
      console.log(`📝 Instantiate tx hash: ${instantiateResult.transactionHash}`);

      return {
        success: true,
        contractAddress: instantiateResult.contractAddress,
        transactionHash: instantiateResult.transactionHash,
        gasUsed: instantiateResult.gasUsed ? Number(instantiateResult.gasUsed) : undefined
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Instantiation failed: ${errorMessage}`);

      return {
        success: false,
        error: errorMessage
      };
    }
  }

  /**
   * Deploy contract (upload + instantiate in sequence)
   *
   * @param config - Contract configuration
   * @param options - Deployment options
   * @returns Promise resolving to deployment result
   */
  async deployContract(
    config: ContractConfig,
    options: DeploymentOptions
  ): Promise<ContractDeploymentResult> {
    const startTime = Date.now();
    console.log(`\n🚀 Deploying ${config.name}...`);

    try {
      // Phase 0: Check existing deployment and handle skip/force options
      const storageManager = getStorageManager(options.storageConfig);
      const existingPhase = await storageManager.getContractPhase(config.name);
      
      if (existingPhase && !options.forceRedeploy) {
        // Contract exists and we're not forcing redeploy
        if (options.skipExisting) {
          const existingCodeId = await storageManager.getContractCodeId(config.name);
          const existingAddress = await storageManager.getContractAddress(config.name);
          
          console.log(`⏭️  Contract ${config.name} already in phase ${existingPhase}, skipping`);
          
          return {
            name: config.name,
            wasmFile: config.wasmFile,
            phase: existingPhase,
            codeId: existingCodeId || undefined,
            address: existingAddress || undefined,
            skipped: true,
            executionTime: Date.now() - startTime
          };
        }
        
        // Check if contract is in the desired final phase and should be skipped
        const shouldSkip = (
          // If uploadOnly and already uploaded, skip
          (options.uploadOnly && existingPhase === DeploymentPhase.UPLOADED) ||
          // If not uploadOnly and already fully deployed, skip
          (!options.uploadOnly && existingPhase === DeploymentPhase.INSTANTIATED)
        );
        
        if (shouldSkip) {
          const existingCodeId = await storageManager.getContractCodeId(config.name);
          const existingAddress = await storageManager.getContractAddress(config.name);
          
          const phaseDescription = options.uploadOnly ? 'uploaded' : 'fully deployed';
          const locationInfo = existingAddress ? ` at ${existingAddress}` : '';
          
          console.log(`✅ Contract ${config.name} already ${phaseDescription}${locationInfo}`);
          
          return {
            name: config.name,
            wasmFile: config.wasmFile,
            phase: existingPhase,
            codeId: existingCodeId || undefined,
            address: existingAddress || undefined,
            skipped: true,
            executionTime: Date.now() - startTime
          };
        }
      }
      
      if (existingPhase && options.forceRedeploy) {
        console.log(`🔄 Force redeploying ${config.name} (was in phase ${existingPhase})`);
      }

      // Phase 1: Load WASM file
      const wasmResult = await loadWasmFile(config.wasmFile, {
        customPath: config.wasmPath,
        logLoading: true
      });

      if (!wasmResult.success || !wasmResult.wasmBytes) {
        return {
          name: config.name,
          wasmFile: config.wasmFile,
          phase: DeploymentPhase.UPLOADED,
          error: wasmResult.error || "Failed to load WASM file",
          executionTime: Date.now() - startTime
        };
      }

      // Phase 2: Upload (unless instantiateOnly)
      let codeId: number | undefined;
      let uploadTxHash: string | undefined;

      if (!options.instantiateOnly) {
        const uploadConfig: UploadConfig = {
          wasmBytes: wasmResult.wasmBytes,
          uploader: this.walletInfo.address,
          gasPrice: this.normalizeGasPrice(options.gasPrice || this.defaultGasPrice)
        };

        if (options.dryRun) {
          console.log(`🧪 [DRY RUN] Would upload ${config.name}`);
          codeId = Math.floor(Math.random() * 1000) + 1000;
          uploadTxHash = `dry_run_upload_${Date.now()}`;
        } else {
          const uploadResult = await this.uploadContract(uploadConfig);

          if (!uploadResult.success) {
            return {
              name: config.name,
              wasmFile: config.wasmFile,
              phase: DeploymentPhase.UPLOADED,
              error: uploadResult.error,
              executionTime: Date.now() - startTime
            };
          }

          codeId = uploadResult.codeId!;
          uploadTxHash = uploadResult.transactionHash!;
        }

        // If upload only, return upload result
        if (options.uploadOnly) {
          const result: ContractDeploymentResult = {
            name: config.name,
            wasmFile: config.wasmFile,
            phase: DeploymentPhase.UPLOADED,
            codeId,
            uploadTxHash,
            executionTime: Date.now() - startTime
          };

          // Store successful upload result in storage
          if (!options.dryRun) {
            await storageManager.storeDeploymentResult(result);
          }

          return result;
        }
      } else {
        // For instantiate only, we need the codeId from somewhere else
        // This would typically come from storage or be provided in config
        throw new Error("InstantiateOnly mode requires codeId to be available");
      }

      // Phase 3: Instantiate (unless uploadOnly)
      if (!options.uploadOnly && codeId) {
        // Resolve placeholders in init message before instantiation
        let resolvedInitMsg = config.initMsg;
        if (options.storageConfig) {
          console.log("🔧 Resolving placeholders in init message...");
          const placeholderResult = await this.resolvePlaceholders(config.initMsg, options.storageConfig);
          
          if (placeholderResult.errors.length > 0) {
            // If placeholder resolution fails, return error
            return {
              name: config.name,
              wasmFile: config.wasmFile,
              phase: DeploymentPhase.UPLOADED,
              codeId,
              uploadTxHash,
              error: `Placeholder resolution failed: ${placeholderResult.errors.join(', ')}`,
              executionTime: Date.now() - startTime
            };
          }
          
          resolvedInitMsg = placeholderResult.resolvedInitMsg;
          
          if (placeholderResult.warnings.length > 0) {
            console.log(`⚠️  Placeholder warnings: ${placeholderResult.warnings.join(', ')}`);
          }
        }

        const instantiateConfig: InstantiateConfig = {
          codeId,
          initMsg: resolvedInitMsg,
          label: config.label || config.name,
          admin: config.admin || this.walletInfo.address,
          funds: [], // Could be extended to support funds
          gasPrice: this.normalizeGasPrice(options.gasPrice || this.defaultGasPrice)
        };

        let contractAddress: string | undefined;
        let instantiateTxHash: string | undefined;

        if (options.dryRun) {
          console.log(`🧪 [DRY RUN] Would instantiate ${config.name}`);
          contractAddress = `thor1dry_run_${Date.now().toString(36)}`;
          instantiateTxHash = `dry_run_instantiate_${Date.now()}`;
        } else {
          const instantiateResult = await this.instantiateContract(instantiateConfig);

          if (!instantiateResult.success) {
            return {
              name: config.name,
              wasmFile: config.wasmFile,
              phase: DeploymentPhase.UPLOADED,
              codeId,
              uploadTxHash,
              error: instantiateResult.error,
              executionTime: Date.now() - startTime
            };
          }

          contractAddress = instantiateResult.contractAddress!;
          instantiateTxHash = instantiateResult.transactionHash!;
        }

        const result: ContractDeploymentResult = {
          name: config.name,
          wasmFile: config.wasmFile,
          phase: DeploymentPhase.INSTANTIATED,
          codeId,
          address: contractAddress,
          uploadTxHash,
          instantiateTxHash,
          executionTime: Date.now() - startTime
        };

        // Store successful deployment result in storage
        if (!options.dryRun) {
          await storageManager.storeDeploymentResult(result);
        }

        return result;
      }

      // Fallback - shouldn't reach here in normal flow
      return {
        name: config.name,
        wasmFile: config.wasmFile,
        phase: DeploymentPhase.UPLOADED,
        codeId,
        uploadTxHash,
        executionTime: Date.now() - startTime
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Failed to deploy ${config.name}: ${errorMessage}`);

      return {
        name: config.name,
        wasmFile: config.wasmFile,
        phase: DeploymentPhase.UPLOADED,
        error: errorMessage,
        executionTime: Date.now() - startTime
      };
    }
  }

  /**
   * Deploy multiple contracts in sequence
   *
   * @param configs - Array of contract configurations
   * @param options - Deployment options
   * @returns Promise resolving to batch deployment result
   */
  async deployContracts(
    configs: ContractConfig[],
    options: DeploymentOptions
  ): Promise<BatchDeploymentResult> {
    const startTime = Date.now();
    console.log(`\n🎯 Starting batch deployment of ${configs.length} contracts...`);

    const results: ContractDeploymentResult[] = [];
    let uploaded = 0;
    let instantiated = 0;
    let skipped = 0;
    let failed = 0;

    for (const config of configs) {
      console.log(`\n📋 Processing ${config.name} (${results.length + 1}/${configs.length})`);

      const result = await this.deployContract(config, options);
      results.push(result);

      // Update counters
      if (result.error) {
        failed++;

        // Stop on error unless continueOnError is enabled
        if (!options.continueOnError) {
          console.log("⏹️  Stopping deployment due to error");
          break;
        }
      } else if (result.skipped) {
        skipped++;
      } else if (result.phase === DeploymentPhase.UPLOADED) {
        uploaded++;
      } else if (result.phase === DeploymentPhase.INSTANTIATED) {
        instantiated++;
      }

      // Log progress
      console.log(`📊 Progress: ${results.length}/${configs.length} processed`);
    }

    const success = failed === 0;
    const executionTime = Date.now() - startTime;

    console.log(`\n📊 Batch deployment ${success ? 'completed' : 'finished with errors'}:`);
    console.log(`   Total: ${configs.length}`);
    console.log(`   Uploaded: ${uploaded}`);
    console.log(`   Instantiated: ${instantiated}`);
    console.log(`   Skipped: ${skipped}`);
    console.log(`   Failed: ${failed}`);
    console.log(`   Execution time: ${(executionTime / 1000).toFixed(2)}s`);

    const summary: DeploymentSummary = {
      total: configs.length,
      uploaded,
      instantiated,
      skipped,
      failed
    };

    return {
      success,
      results,
      summary,
      executionTime
    };
  }

  /**
   * Validate deployment environment before deployment
   *
   * @param configs - Contract configurations to validate
   * @param options - Deployment options
   * @returns Promise resolving to validation result
   */
  async validateDeployment(
    configs: ContractConfig[],
    options: DeploymentOptions
  ): Promise<ValidationResult> {
    console.log("🔍 Validating deployment environment...");

    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      // Validate wallet connection
      const walletValidation = await validateWalletConnection(
        this.walletInfo,
        { chainId: "", rpc: "" }, // Minimal config for validation
        false
      );

      if (!walletValidation.valid) {
        errors.push(`Wallet validation failed: ${walletValidation.error}`);
      }

      // Validate contract configurations
      for (const config of configs) {
        if (!config.name || config.name.trim() === '') {
          errors.push(`Contract name is required`);
        }

        if (!config.wasmFile || config.wasmFile.trim() === '') {
          errors.push(`WASM file is required for ${config.name}`);
        }

        if (!config.wasmFile.endsWith('.wasm')) {
          errors.push(`WASM file must have .wasm extension: ${config.wasmFile}`);
        }

        if (!config.initMsg) {
          errors.push(`Init message is required for ${config.name}`);
        }

        // Validate WASM file existence
        try {
          const wasmResult = await loadWasmFile(config.wasmFile, {
            customPath: config.wasmPath,
            logLoading: false
          });

          if (!wasmResult.success) {
            errors.push(`WASM file not found or invalid: ${config.wasmFile} - ${wasmResult.error}`);
          } else if (wasmResult.fileSize > 10 * 1024 * 1024) {
            warnings.push(`Large WASM file: ${config.wasmFile} (${(wasmResult.fileSize / 1024 / 1024).toFixed(1)}MB)`);
          }
        } catch (error) {
          errors.push(`Failed to validate WASM file ${config.wasmFile}: ${error}`);
        }
      }

      // Check for duplicate contract names
      const contractNames = configs.map(c => c.name);
      const duplicates = contractNames.filter((name, index) => contractNames.indexOf(name) !== index);
      if (duplicates.length > 0) {
        errors.push(`Duplicate contract names found: ${duplicates.join(', ')}`);
      }

      // Check for duplicate WASM files
      const wasmFiles = configs.map(c => c.wasmFile);
      const duplicateWasm = wasmFiles.filter((file, index) => wasmFiles.indexOf(file) !== index);
      if (duplicateWasm.length > 0) {
        warnings.push(`Duplicate WASM files found: ${duplicateWasm.join(', ')}`);
      }

      const valid = errors.length === 0;

      console.log(`✅ Validation ${valid ? 'passed' : 'failed'}: ${errors.length} errors, ${warnings.length} warnings`);

      return {
        valid,
        errors,
        warnings
      };

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Validation failed: ${errorMessage}`);

      return {
        valid: false,
        errors: [`Validation error: ${errorMessage}`],
        warnings
      };
    }
  }

  /**
   * Normalize gas price to the format expected by CosmJS
   */
  private normalizeGasPrice(gasPrice: string): number | "auto" {
    if (gasPrice === "auto") {
      return "auto";
    }

    // If it's a numeric string, convert to number
    const numericGasPrice = parseFloat(gasPrice);
    if (!isNaN(numericGasPrice)) {
      return numericGasPrice;
    }

    // For gas prices with denomination (like "0.02rune"), return "auto" as fallback
    // The CosmJS library will handle this appropriately
    return "auto";
  }

  /**
   * Get wallet information
   */
  getWalletInfo(): WalletInfo {
    return this.walletInfo;
  }

  /**
   * Update wallet information
   */
  updateWallet(walletInfo: WalletInfo): void {
    this.walletInfo = walletInfo;
  }

  /**
   * Get default gas settings
   */
  getGasSettings(): { gasPrice: string; gasLimit: number } {
    return {
      gasPrice: this.defaultGasPrice,
      gasLimit: this.defaultGasLimit
    };
  }

  /**
   * Update default gas settings
   */
  updateGasSettings(gasPrice?: string, gasLimit?: number): void {
    if (gasPrice) this.defaultGasPrice = gasPrice;
    if (gasLimit) this.defaultGasLimit = gasLimit;
  }
}

/**
 * Factory function to create deployment engine
 *
 * @param walletInfo - Wallet information
 * @param gasPrice - Default gas price
 * @param gasLimit - Default gas limit
 * @returns New CoreDeploymentEngine instance
 */
export function createDeploymentEngine(
  walletInfo: WalletInfo,
  gasPrice = "auto",
  gasLimit = 2000000
): CoreDeploymentEngine {
  return new CoreDeploymentEngine(walletInfo, gasPrice, gasLimit);
}

/**
 * Validate single contract configuration
 *
 * @param config - Contract configuration to validate
 * @returns Validation result
 */
export function validateContractConfig(config: ContractConfig): ValidationResult {
  const errors: string[] = [];

  if (!config.name || config.name.trim() === '') {
    errors.push('Contract name is required');
  }

  if (!config.wasmFile || config.wasmFile.trim() === '') {
    errors.push('WASM file is required');
  }

  if (config.wasmFile && !config.wasmFile.endsWith('.wasm')) {
    errors.push('WASM file must have .wasm extension');
  }

  if (!config.initMsg) {
    errors.push('Init message is required');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validate multiple contract configurations
 *
 * @param configs - Array of contract configurations
 * @returns Batch validation result
 */
export function validateContractConfigs(configs: ContractConfig[]): {
  valid: boolean;
  errors: { [contractName: string]: string[] };
} {
  const errors: { [contractName: string]: string[] } = {};
  let valid = true;

  for (const config of configs) {
    const configErrors = validateContractConfig(config);
    if (configErrors.errors.length > 0) {
      errors[config.name || 'unnamed'] = configErrors.errors;
      valid = false;
    }
  }

  return { valid, errors };
}
