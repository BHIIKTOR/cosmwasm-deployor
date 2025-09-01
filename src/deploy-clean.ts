import * as fs from 'fs';
import * as path from 'path';
import { loadContractStorage, StorageConfig } from './individual-storage.js';
import { DEPLOYMENTS_PATH } from './config.js';

// Configuration for clean operation
export interface CleanConfig {
  contractNames?: string[];
  cleanAll?: boolean;
  force?: boolean;
  removeArtifacts?: boolean;
}

// Result of clean operation
export interface CleanResult {
  success: boolean;
  cleanedContracts: string[];
  errors: string[];
  warnings: string[];
}

// Single contract clean result
export interface ContractCleanResult {
  contractName: string;
  success: boolean;
  actions: string[];
  errors: string[];
  warnings: string[];
}

/**
 * Main class for cleaning deployed contracts
 */
export class DeploymentCleaner {
  private storageConfig: StorageConfig;

  constructor(storageConfig?: StorageConfig) {
    this.storageConfig = storageConfig || {
      baseDir: DEPLOYMENTS_PATH,
      network: 'thorchain'
    };
  }

  /**
   * Clean deployed contracts based on configuration
   */
  async cleanContracts(config: CleanConfig): Promise<CleanResult> {
    const result: CleanResult = {
      success: true,
      cleanedContracts: [],
      errors: [],
      warnings: []
    };

    try {
      let contractsToClean: string[] = [];

      if (config.cleanAll) {
        // Find all deployed contracts
        contractsToClean = await this.findAllDeployedContracts();
      } else if (config.contractNames && config.contractNames.length > 0) {
        contractsToClean = config.contractNames;
      } else {
        result.errors.push('No contracts specified for cleaning. Use --all or specify contract names.');
        result.success = false;
        return result;
      }

      if (contractsToClean.length === 0) {
        result.warnings.push('No contracts found to clean.');
        return result;
      }

      // Clean each contract
      for (const contractName of contractsToClean) {
        const contractResult = await this.cleanSingleContract(contractName, config);
        
        if (contractResult.success) {
          result.cleanedContracts.push(contractName);
        } else {
          result.success = false;
          result.errors.push(...contractResult.errors);
        }

        result.warnings.push(...contractResult.warnings);
      }

      // Clean empty directories if requested
      if (result.success) {
        await this.cleanEmptyDirectories();
      }

    } catch (error) {
      result.success = false;
      result.errors.push(`Clean operation failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Clean a single contract
   */
  async cleanSingleContract(contractName: string, config: CleanConfig): Promise<ContractCleanResult> {
    const result: ContractCleanResult = {
      contractName,
      success: true,
      actions: [],
      errors: [],
      warnings: []
    };

    try {
      // Check if contract exists
      let contractExists = false;
      try {
        const storage = await loadContractStorage(this.storageConfig, contractName);
        contractExists = !!storage;
      } catch (error) {
        // Contract doesn't exist, which is fine for cleaning
      }

      if (!contractExists && !config.force) {
        result.warnings.push(`Contract '${contractName}' not found in storage - skipping`);
        return result;
      }

      // Paths to clean
      const contractStoragePath = path.join(this.storageConfig.baseDir, `${contractName}.json`);
      const configsDir = path.join(path.dirname(this.storageConfig.baseDir), 'configs');
      const contractConfigPath = path.join(configsDir, `${contractName}.json`);
      
      // Clean storage file
      if (fs.existsSync(contractStoragePath)) {
        result.actions.push(`Remove storage file: ${contractStoragePath}`);
        fs.unlinkSync(contractStoragePath);
      }

      // Clean config file if it exists
      if (fs.existsSync(contractConfigPath)) {
        result.actions.push(`Remove config file: ${contractConfigPath}`);
        fs.unlinkSync(contractConfigPath);
      }

      // Clean artifacts if requested
      if (config.removeArtifacts) {
        const artifactPaths = this.findContractArtifacts(contractName);
        for (const artifactPath of artifactPaths) {
          if (fs.existsSync(artifactPath)) {
            result.actions.push(`Remove artifact: ${artifactPath}`);
            fs.unlinkSync(artifactPath);
          }
        }
      }

      if (result.actions.length === 0) {
        result.warnings.push(`No files found to clean for contract '${contractName}'`);
      }

    } catch (error) {
      result.success = false;
      result.errors.push(`Failed to clean contract '${contractName}': ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Find all deployed contracts by scanning the deployed directory
   */
  async findAllDeployedContracts(): Promise<string[]> {
    const contracts: string[] = [];

    if (!fs.existsSync(this.storageConfig.baseDir)) {
      return contracts;
    }

    const files = fs.readdirSync(this.storageConfig.baseDir);
    
    for (const file of files) {
      if (file.endsWith('.json')) {
        const contractName = path.basename(file, '.json');
        contracts.push(contractName);
      }
    }

    return contracts;
  }

  /**
   * Find artifact files for a contract
   */
  private findContractArtifacts(contractName: string): string[] {
    const artifacts: string[] = [];
    const artifactsDir = 'artifacts';

    if (!fs.existsSync(artifactsDir)) {
      return artifacts;
    }

    // Common artifact patterns
    const patterns = [
      `${contractName}.wasm`,
      `${contractName.replace(/-/g, '_')}.wasm`,
      `rujira_${contractName.replace(/-/g, '_')}.wasm`,
      `${contractName}.wasm.gz`,
      `${contractName.replace(/-/g, '_')}.wasm.gz`,
      `rujira_${contractName.replace(/-/g, '_')}.wasm.gz`
    ];

    for (const pattern of patterns) {
      const artifactPath = path.join(artifactsDir, pattern);
      if (fs.existsSync(artifactPath)) {
        artifacts.push(artifactPath);
      }
    }

    return artifacts;
  }

  /**
   * Clean empty directories after cleanup
   */
  private async cleanEmptyDirectories(): Promise<void> {
    const configsDir = path.join(path.dirname(this.storageConfig.baseDir), 'configs');
    const dirsToCheck = [
      this.storageConfig.baseDir,
      configsDir
    ];

    for (const dir of dirsToCheck) {
      if (fs.existsSync(dir)) {
        try {
          const files = fs.readdirSync(dir);
          if (files.length === 0) {
            // Don't remove the directories themselves, just warn if they're empty
            console.log(`Directory '${dir}' is now empty`);
          }
        } catch (error) {
          // Ignore errors checking directories
        }
      }
    }
  }

  /**
   * Interactive confirmation for cleaning
   */
  async confirmClean(contractNames: string[], config: CleanConfig): Promise<boolean> {
    if (config.force) {
      return true;
    }

    // In a real implementation, this would use an interactive prompt
    // For now, we'll assume confirmation is needed
    console.log(`About to clean the following contracts: ${contractNames.join(', ')}`);
    console.log('Use --force to skip confirmation');
    
    return false; // Require explicit --force flag
  }

  /**
   * Get clean status for contracts
   */
  async getCleanStatus(contractNames?: string[]): Promise<{
    deployedContracts: string[];
    contractStatuses: Record<string, {
      hasStorage: boolean;
      hasConfig: boolean;
      hasArtifacts: boolean;
      artifacts: string[];
    }>;
  }> {
    const deployedContracts = await this.findAllDeployedContracts();
    const contractsToCheck = contractNames || deployedContracts;
    const contractStatuses: Record<string, any> = {};

    for (const contractName of contractsToCheck) {
      const storageExists = fs.existsSync(path.join(this.storageConfig.baseDir, `${contractName}.json`));
      const configsDir = path.join(path.dirname(this.storageConfig.baseDir), 'configs');
      const configExists = fs.existsSync(path.join(configsDir, `${contractName}.json`));
      const artifacts = this.findContractArtifacts(contractName);

      contractStatuses[contractName] = {
        hasStorage: storageExists,
        hasConfig: configExists,
        hasArtifacts: artifacts.length > 0,
        artifacts
      };
    }

    return {
      deployedContracts,
      contractStatuses
    };
  }
}

/**
 * Convenience function to clean contracts
 */
export async function cleanContracts(config: CleanConfig): Promise<CleanResult> {
  const cleaner = new DeploymentCleaner();
  return cleaner.cleanContracts(config);
}

/**
 * Convenience function to get clean status
 */
export async function getCleanStatus(contractNames?: string[]): Promise<{
  deployedContracts: string[];
  contractStatuses: Record<string, {
    hasStorage: boolean;
    hasConfig: boolean;
    hasArtifacts: boolean;
    artifacts: string[];
  }>;
}> {
  const cleaner = new DeploymentCleaner();
  return cleaner.getCleanStatus(contractNames);
}

/**
 * CLI handler for deploy-clean command
 */
export async function handleDeployClean(args: string[]): Promise<void> {
  const config: CleanConfig = {
    contractNames: [],
    cleanAll: false,
    force: false,
    removeArtifacts: false
  };

  // Parse command line arguments
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    switch (arg) {
      case '--all':
        config.cleanAll = true;
        break;
      case '--force':
        config.force = true;
        break;
      case '--artifacts':
        config.removeArtifacts = true;
        break;
      case '--status':
        // Show status instead of cleaning
        const status = await getCleanStatus();
        console.log('\n📊 Contract Clean Status:');
        console.log(`\nDeployed contracts (${status.deployedContracts.length}):`);
        
        if (status.deployedContracts.length === 0) {
          console.log('  None found');
        } else {
          for (const contractName of status.deployedContracts) {
            const contractStatus = status.contractStatuses[contractName];
            console.log(`\n  ${contractName}:`);
            console.log(`    Storage: ${contractStatus.hasStorage ? '✅' : '❌'}`);
            console.log(`    Config: ${contractStatus.hasConfig ? '✅' : '❌'}`);
            console.log(`    Artifacts: ${contractStatus.hasArtifacts ? '✅ (' + contractStatus.artifacts.length + ')' : '❌'}`);
            
            if (contractStatus.artifacts.length > 0) {
              console.log(`      ${contractStatus.artifacts.join(', ')}`);
            }
          }
        }
        return;
      default:
        if (!arg.startsWith('--')) {
          config.contractNames!.push(arg);
        }
        break;
    }
  }

  // Execute clean operation
  const cleaner = new DeploymentCleaner();
  
  // Get contracts to clean for confirmation
  let contractsToClean: string[] = [];
  if (config.cleanAll) {
    contractsToClean = await cleaner.findAllDeployedContracts();
  } else if (config.contractNames && config.contractNames.length > 0) {
    contractsToClean = config.contractNames;
  }

  if (contractsToClean.length === 0) {
    console.log('❌ No contracts specified or found for cleaning');
    console.log('Usage: deploy-clean [contract-name...] [options]');
    console.log('Options:');
    console.log('  --all           Clean all deployed contracts');
    console.log('  --force         Skip confirmation prompts');
    console.log('  --artifacts     Also remove artifact files');
    console.log('  --status        Show current clean status');
    return;
  }

  // Confirm operation
  const confirmed = await cleaner.confirmClean(contractsToClean, config);
  if (!confirmed) {
    console.log('❌ Operation cancelled - use --force to proceed without confirmation');
    return;
  }

  // Execute clean
  console.log(`\n🧹 Cleaning ${contractsToClean.length} contract(s)...`);
  
  const result = await cleaner.cleanContracts(config);

  if (result.success) {
    console.log(`\n✅ Successfully cleaned ${result.cleanedContracts.length} contract(s)`);
    if (result.cleanedContracts.length > 0) {
      console.log(`   Cleaned: ${result.cleanedContracts.join(', ')}`);
    }
  } else {
    console.log('\n❌ Clean operation failed');
  }

  // Show warnings
  if (result.warnings.length > 0) {
    console.log('\n⚠️  Warnings:');
    for (const warning of result.warnings) {
      console.log(`  - ${warning}`);
    }
  }

  // Show errors
  if (result.errors.length > 0) {
    console.log('\n� Errors:');
    for (const error of result.errors) {
      console.log(`  - ${error}`);
    }
  }
}
