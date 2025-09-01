import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { WaterfallDeploymentManager, type WaterfallDeploymentResult } from "./waterfall-deploy.js";
import {
  getStorageManager,
  type StorageConfig,
  DeploymentPhase
} from "./core/index.js";
import { createConfigLoader } from "./core/config-loader.js";
import { CONFIGS_PATH, DEPLOYMENTS_PATH } from "./config.js";

// Strategy definition interfaces
export interface ContractDependency {
  wasmFile: string;
  dependencies: string[]; // List of WASM files this contract depends on
}

export interface DeploymentStrategy {
  name: string;
  description: string;
  contracts: ContractDependency[];
  configPath?: string;
  storagePath?: string;
}

export interface StrategyExecutionOptions {
  strategyFile: string;
  configPath?: string;
  storagePath?: string;
  skipExisting?: boolean;
  force?: boolean;
}

/**
 * Load deployment strategy from JSON file
 */
export async function loadStrategy(strategyFile: string): Promise<DeploymentStrategy> {
  console.log(`📋 Loading deployment strategy: ${strategyFile}`);

  if (!existsSync(strategyFile)) {
    throw new Error(`❌ Strategy file not found: ${strategyFile}`);
  }

  try {
    const strategyContent = await readFile(strategyFile, 'utf-8');
    const rawStrategy = JSON.parse(strategyContent);

    // Validate basic structure
    if (!rawStrategy.name || !rawStrategy.contracts || !Array.isArray(rawStrategy.contracts)) {
      throw new Error("❌ Invalid strategy format. Missing required fields: name, contracts");
    }

    // Check if strategy already uses the new ContractDependency format
    if (rawStrategy.contracts.length > 0 && typeof rawStrategy.contracts[0] === 'object' && rawStrategy.contracts[0].wasmFile) {
      console.log("✅ Strategy already uses ContractDependency format");
      return rawStrategy as DeploymentStrategy;
    }

    // Convert simple string array format to ContractDependency objects
    console.log("🔄 Converting simple string format to ContractDependency format...");

    const configPath = rawStrategy.configDir || CONFIGS_PATH;
    const contracts: ContractDependency[] = [];

    for (const contractName of rawStrategy.contracts) {
      const wasmFile = `${contractName}.wasm`;
      const configFile = join(configPath, `${contractName}.json`);

      let dependencies: string[] = [];

      // Try to read dependencies from config file
      if (existsSync(configFile)) {
        try {
          const configContent = await readFile(configFile, 'utf-8');
          const config = JSON.parse(configContent);
          dependencies = config.dependencies || [];
        } catch (error) {
          console.warn(`⚠️  Could not read dependencies from ${configFile}: ${error}`);
        }
      } else {
        console.warn(`⚠️  Config file not found: ${configFile}`);
      }

      contracts.push({
        wasmFile,
        dependencies
      });
    }

    const strategy: DeploymentStrategy = {
      name: rawStrategy.name,
      description: rawStrategy.description,
      contracts,
      configPath: rawStrategy.configDir,
      storagePath: rawStrategy.storagePath
    };

    console.log(`✅ Loaded strategy: "${strategy.name}"`);
    console.log(`📝 Description: ${strategy.description || 'No description'}`);
    console.log(`📦 Contracts: ${strategy.contracts.length}`);
    console.log();

    return strategy;
  } catch (error) {
    console.error("❌ Failed to load strategy:", error);
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Perform topological sort on contracts based on dependencies
 * Returns contracts in deployment order (dependencies first)
 */
export function topologicalSort(contracts: ContractDependency[]): string[] {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: string[] = [];

  // Create a map for easy lookup
  const contractMap = new Map<string, ContractDependency>();
  for (const contract of contracts) {
    contractMap.set(contract.wasmFile, contract);
  }

  function visit(wasmFile: string): void {
    if (visited.has(wasmFile)) {
      return;
    }

    if (visiting.has(wasmFile)) {
      throw new Error(`❌ Circular dependency detected involving: ${wasmFile}`);
    }

    visiting.add(wasmFile);

    const contract = contractMap.get(wasmFile);
    if (contract) {
      // Visit all dependencies first
      for (const dep of contract.dependencies) {
        if (contractMap.has(dep)) {
          visit(dep);
        } else {
          console.warn(`⚠️  Dependency ${dep} not found in strategy for ${wasmFile}`);
        }
      }
    }

    visiting.delete(wasmFile);
    visited.add(wasmFile);
    result.push(wasmFile);
  }

  // Visit all contracts
  for (const contract of contracts) {
    visit(contract.wasmFile);
  }

  return result;
}

/**
 * Validate that all contract dependencies are available
 */
export function validateStrategy(strategy: DeploymentStrategy): void {
  console.log(`🔍 Validating strategy: ${strategy.name}`);

  const allContracts = new Set(strategy.contracts.map(c => c.wasmFile));

  for (const contract of strategy.contracts) {
    for (const dep of contract.dependencies) {
      if (!allContracts.has(dep)) {
        throw new Error(
          `❌ Invalid dependency: ${contract.wasmFile} depends on ${dep}, but ${dep} is not in the strategy`
        );
      }
    }
  }

  // Check for circular dependencies by attempting topological sort
  try {
    const sortedOrder = topologicalSort(strategy.contracts);
    console.log("✅ Strategy validated. Deployment order:", sortedOrder);
  } catch (error) {
    throw new Error(`❌ Strategy validation failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Filter contracts that need to be deployed (skip already deployed if requested)
 */
export async function filterContractsToDeploy(
  contracts: string[],
  storageConfig: StorageConfig,
  skipExisting: boolean
): Promise<string[]> {
  if (!skipExisting) {
    return contracts;
  }

  const storageManager = getStorageManager(storageConfig);
  const contractsToDeply: string[] = [];

  for (const wasmFile of contracts) {
    const contractName = wasmFile.replace('.wasm', '');
    const phase = await storageManager.getContractPhase(contractName);
    
    if (phase === DeploymentPhase.INSTANTIATED) {
      console.log(`⏭️  Skipping ${wasmFile} (already deployed)`);
    } else {
      contractsToDeply.push(wasmFile);
    }
  }

  console.log(`📋 Filtered contracts: ${contractsToDeply.length}/${contracts.length} to deploy`);
  return contractsToDeply;
}

/**
 * Execute deployment strategy
 */
export async function executeStrategy(options: StrategyExecutionOptions): Promise<WaterfallDeploymentResult> {
  console.log("🎯 EXECUTING DEPLOYMENT STRATEGY");
  console.log("=================================");

  // Load strategy
  const strategy = await loadStrategy(options.strategyFile);

  // Validate strategy
  validateStrategy(strategy);

  // Determine paths
  const configPath = options.configPath || strategy.configPath || CONFIGS_PATH;
  const storagePath = options.storagePath || strategy.storagePath || DEPLOYMENTS_PATH;

  console.log(`📂 Config path: ${configPath}`);
  console.log(`💾 Storage path: ${storagePath}`);

  // Sort contracts by dependencies
  const sortedOrder = topologicalSort(strategy.contracts);
  console.log(`📋 Deployment order: ${sortedOrder.join(' → ')}`);

  // Setup storage config for unified storage system
  const storageConfig: StorageConfig = {
    network: "thorchain",
    baseDir: storagePath
  };

  // Filter contracts if skipExisting is enabled
  const contractsToDeply = await filterContractsToDeploy(
    sortedOrder,
    storageConfig,
    options.skipExisting || false
  );

  if (contractsToDeply.length === 0) {
    console.log("✅ All contracts already deployed. Nothing to do.");
    return {
      totalContracts: 0,
      successful: 0,
      failed: 0,
      results: new Map(),
      deploymentOrder: [],
      executionTime: 0
    };
  }

  console.log(`\n🚀 Deploying ${contractsToDeply.length} contracts...`);

  // Convert strategy to waterfall config format
  const waterfallConfig = await convertStrategyToWaterfallConfig(strategy, configPath, storagePath, options);

  // Initialize wallet and client
  const { DEPLOYMENT_CONFIG, mnemonic } = await import('./config.js');
  const walletUtils = await import('./utils/wallet.js');

  const networkConfig = {
    chainId: DEPLOYMENT_CONFIG.network,
    rpc: DEPLOYMENT_CONFIG.rpc,
    explorer: DEPLOYMENT_CONFIG.chainExplorer
  };

  const walletInfo = await walletUtils.createWalletAndClient(
    networkConfig,
    DEPLOYMENT_CONFIG.gasPrice,
    mnemonic
  );

  // Create waterfall deployment manager
  const manager = new WaterfallDeploymentManager(walletInfo, waterfallConfig);

  // Execute waterfall deployment
  const results = await manager.deployAll();

  console.log(`\n🎉 Strategy "${strategy.name}" executed successfully!`);
  console.log(`📊 Deployed ${results.successful}/${results.totalContracts} contracts`);

  return results;
}

/**
 * Convert DeploymentStrategy to WaterfallDeploymentConfig
 * Now reads uploadOnly flags from individual contract configs
 */
async function convertStrategyToWaterfallConfig(
  strategy: DeploymentStrategy,
  configPath: string,
  storagePath: string,
  options: StrategyExecutionOptions
): Promise<import('./waterfall-deploy.js').WaterfallDeploymentConfig> {
  console.log("🔧 Converting strategy to waterfall config with uploadOnly support...");
  
  const configLoader = createConfigLoader(configPath);
  const contracts: import('./waterfall-deploy.js').WaterfallContractConfig[] = [];

  for (let index = 0; index < strategy.contracts.length; index++) {
    const contract = strategy.contracts[index];
    const contractName = contract.wasmFile.replace('.wasm', '');

    // Load individual contract config to check uploadOnly flag
    const configResult = await configLoader.loadContractConfig(contractName);
    
    let uploadOnly = false;
    if (configResult.success && configResult.config) {
      uploadOnly = configResult.config.uploadOnly || false;
      
      if (configResult.warnings && configResult.warnings.length > 0) {
        console.warn(`⚠️  Config warnings for ${contractName}: ${configResult.warnings.join(', ')}`);
      }
    } else {
      console.warn(`⚠️  Could not load config for ${contractName}: ${configResult.error || 'Unknown error'}`);
    }

    if (uploadOnly) {
      console.log(`📤 Contract ${contractName} marked as upload-only`);
    }

    // For strategy dependencies, we should not create generic waterfall dependencies
    // because the individual contract configs already have proper placeholders.
    // Waterfall dependencies are mainly for legacy waterfall configs.
    contracts.push({
      contractName,
      wasmFileName: contract.wasmFile,
      priority: index + 1, // Use order as priority
      dependencies: [], // Let the placeholder resolver handle existing placeholders in config files
      initConfigPath: `${contractName}.json`,
      label: contractName,
      uploadOnly // Include uploadOnly flag in waterfall config
    });
  }

  return {
    contracts,
    artifactsDir: "./artifacts",
    configsDir: configPath,
    schemasDir: "./schemas",
    storageConfig: {
      baseDir: storagePath,
      network: "thorchain"
    },
    deploymentOptions: {
      storageConfig: {
        baseDir: storagePath,
        network: "thorchain"
      },
      skipExisting: options.skipExisting,
      forceRedeploy: options.force
    }
  };
}

/**
 * Generate dependency graph visualization (text-based)
 */
export function generateDependencyGraph(strategy: DeploymentStrategy): string {
  const lines: string[] = [];
  lines.push(`\nDependency Graph for "${strategy.name}":`);
  lines.push(`=${"=".repeat(strategy.name.length + 25)}`);

  for (const contract of strategy.contracts) {
    const contractName = contract.wasmFile.replace('.wasm', '');
    if (contract.dependencies.length === 0) {
      lines.push(`📦 ${contractName} (no dependencies)`);
    } else {
      lines.push(`📦 ${contractName} depends on:`);
      for (const dep of contract.dependencies) {
        const depName = dep.replace('.wasm', '');
        lines.push(`   └── 📦 ${depName}`);
      }
    }
  }

  // Show deployment order
  const deploymentOrder = topologicalSort(strategy.contracts);
  lines.push("\n🎯 Deployment Order:");
  lines.push("==================");
  for (let i = 0; i < deploymentOrder.length; i++) {
    const contractName = deploymentOrder[i].replace('.wasm', '');
    lines.push(`${i + 1}. 📦 ${contractName}`);
  }

  return lines.join('\n');
}

/**
 * CLI interface for strategy execution
 */
export async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // Parse command line arguments
  const strategyArg = args.find(arg => arg.startsWith('--strategy='));
  const configPathArg = args.find(arg => arg.startsWith('--config-path='));
  const storagePathArg = args.find(arg => arg.startsWith('--storage-path='));
  const skipExistingFlag = args.includes('--skip-existing');
  const forceFlag = args.includes('--force');
  const visualizeFlag = args.includes('--visualize');
  const helpFlag = args.includes('--help') || args.includes('-h');

  if (helpFlag) {
    console.log(`
🎯 Rujira Strategy Deployment Tool

Usage:
  bun src/deploy-strategy.ts --strategy=<strategy-file> [options]

Options:
  --strategy=<file>      Path to strategy JSON file (required)
  --config-path=<path>   Path to contract config directory (default: ./configs)
  --storage-path=<path>  Path to address storage file (default: ./deployed/addresses.json)
  --skip-existing       Skip contracts that are already deployed
  --force               Force deployment and overwrite existing deployments
  --visualize           Show dependency graph and exit
  --help, -h            Show this help message

Examples:
  # Deploy full ecosystem strategy
  bun src/deploy-strategy.ts --strategy=./strategies/full-ecosystem.json

  # Deploy with custom config path
  bun src/deploy-strategy.ts --strategy=./strategies/minimal.json --config-path=./custom-configs

  # Visualize dependency graph
  bun src/deploy-strategy.ts --strategy=./strategies/full-ecosystem.json --visualize

  # Skip already deployed contracts
  bun src/deploy-strategy.ts --strategy=./strategies/full-ecosystem.json --skip-existing

Strategy File Format:
{
  "name": "My Strategy",
  "description": "Deploy core contracts",
  "contracts": [
    {
      "wasmFile": "rujira_fin.wasm",
      "dependencies": []
    },
    {
      "wasmFile": "rujira_ghost_registry.wasm",
      "dependencies": ["rujira_fin.wasm"]
    }
  ]
}
`);
    return;
  }

  const strategyFile = strategyArg ? strategyArg.split('=')[1] : null;

  if (!strategyFile) {
    console.error("❌ No strategy file specified. Use --strategy=<file>");
    console.log("Use --help for more information.");
    process.exit(1);
  }

  try {
    const strategy = await loadStrategy(strategyFile);

    if (visualizeFlag) {
      console.log(generateDependencyGraph(strategy));
      return;
    }

    const options: StrategyExecutionOptions = {
      strategyFile,
      configPath: configPathArg ? configPathArg.split('=')[1] : undefined,
      storagePath: storagePathArg ? storagePathArg.split('=')[1] : undefined,
      skipExisting: skipExistingFlag,
      force: forceFlag
    };

    await executeStrategy(options);

  } catch (error) {
    console.error("\n💥 STRATEGY DEPLOYMENT FAILED");
    console.error("==============================");
    console.error(error);
    process.exit(1);
  }
}

// Check if this is being run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(console.error);
}
