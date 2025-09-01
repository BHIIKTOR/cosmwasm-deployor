import { readFileSync, readdirSync } from 'fs';
import { join, extname } from 'path';
import { CONFIGS_PATH, ARTIFACTS_PATH } from './config.js';

export interface ContractConfig {
  name: string;
  wasmPath: string;
  label: string;
  initMsg: any;
  admin?: string | null;
  dependencies?: string[];
}

export interface ContractConfigJson {
  admin?: string | null;
  label: string;
  initMsg: any;
  dependencies?: string[];
}

/**
 * Load all contract configurations from JSON files in the configs directory
 */
export function loadContractConfigs(): ContractConfig[] {
  const configFiles = readdirSync(CONFIGS_PATH)
    .filter(file => extname(file) === '.json')
    .sort(); // Sort for consistent ordering

  const contracts: ContractConfig[] = [];

  for (const configFile of configFiles) {
    try {
      const configPath = join(CONFIGS_PATH, configFile);
      const rawConfig = JSON.parse(readFileSync(configPath, 'utf8')) as ContractConfigJson;
      
      // Extract contract name from filename (remove .json extension)
      const contractName = configFile.replace('.json', '');
      
      // Convert to expected wasm filename format
      const wasmFilename = `${contractName}.wasm`;
      const wasmPath = join(ARTIFACTS_PATH, wasmFilename);
      
      const contract: ContractConfig = {
        name: contractName,
        wasmPath,
        label: rawConfig.label,
        initMsg: rawConfig.initMsg,
        admin: rawConfig.admin,
        dependencies: rawConfig.dependencies || []
      };

      contracts.push(contract);
    } catch (error) {
      console.error(`❌ Failed to load contract config from ${configFile}:`, error);
      throw new Error(`Failed to load contract configuration from ${configFile}`);
    }
  }

  console.log(`📦 Loaded ${contracts.length} contract configurations from ${CONFIGS_PATH}`);
  return contracts;
}

/**
 * Resolve contract address placeholders in initMsg
 * Replaces {contract_name.wasm} with actual deployed addresses
 * 
 * @deprecated This function provides limited placeholder support and is kept for backward compatibility.
 * For new code, use the unified placeholder resolver system from './core/placeholder-resolver.js'
 * which supports all placeholder types:
 * - {contract_name.wasm} - Contract addresses
 * - {CODE_ID.contract_name.wasm} - Contract code IDs
 * - {CHECKSUM.contract_name.wasm} - Contract checksums
 * - {DEPLOYER_ADDRESS} - Deployer address
 * 
 * Example migration:
 * ```typescript
 * import { createPlaceholderResolver } from './core/placeholder-resolver.js';
 * 
 * const context = { walletInfo, storageConfig };
 * const resolver = createPlaceholderResolver(context);
 * const result = await resolver.resolveAll(initMsg);
 * ```
 */
export function resolveContractPlaceholders(
  initMsg: any, 
  deployedAddresses: Map<string, string>
): any {
  console.warn('⚠️  resolveContractPlaceholders is deprecated. Use unified placeholder resolver from ./core/placeholder-resolver.js for full functionality.');
  
  if (typeof initMsg === 'string') {
    // Check if it's a placeholder pattern {contract_name.wasm}
    const placeholderMatch = initMsg.match(/^\{(.+\.wasm)\}$/);
    if (placeholderMatch) {
      const contractKey = placeholderMatch[1];
      const address = deployedAddresses.get(contractKey);
      if (address) {
        return address;
      } else {
        console.warn(`⚠️  Placeholder ${initMsg} not found in deployed addresses`);
        return null;
      }
    }
    return initMsg;
  }
  
  if (Array.isArray(initMsg)) {
    return initMsg.map(item => resolveContractPlaceholders(item, deployedAddresses));
  }
  
  if (typeof initMsg === 'object' && initMsg !== null) {
    const resolved: any = {};
    for (const [key, value] of Object.entries(initMsg)) {
      resolved[key] = resolveContractPlaceholders(value, deployedAddresses);
    }
    return resolved;
  }
  
  return initMsg;
}

/**
 * Sort contracts by their dependencies to ensure correct deployment order
 */
export function sortContractsByDependencies(contracts: ContractConfig[]): ContractConfig[] {
  const sorted: ContractConfig[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  function visit(contractName: string): void {
    if (visiting.has(contractName)) {
      throw new Error(`Circular dependency detected involving ${contractName}`);
    }
    
    if (visited.has(contractName)) {
      return;
    }

    visiting.add(contractName);
    
    const contract = contracts.find(c => c.name === contractName);
    if (!contract) {
      throw new Error(`Contract ${contractName} not found in configurations`);
    }

    // Visit all dependencies first
    for (const dep of contract.dependencies || []) {
      const depName = dep.replace('.wasm', '');
      visit(depName);
    }

    visiting.delete(contractName);
    visited.add(contractName);
    sorted.push(contract);
  }

  // Visit all contracts
  for (const contract of contracts) {
    visit(contract.name);
  }

  console.log(`🔄 Sorted contracts by dependencies: ${sorted.map(c => c.name).join(', ')}`);
  return sorted;
}

/**
 * Get contract configuration by name
 */
export function getContractConfig(name: string): ContractConfig | undefined {
  const contracts = loadContractConfigs();
  return contracts.find(contract => contract.name === name);
}

/**
 * Validate that all contract dependencies exist in the configurations
 */
export function validateContractDependencies(contracts: ContractConfig[]): void {
  const contractNames = new Set(contracts.map(c => c.name));
  
  for (const contract of contracts) {
    for (const dep of contract.dependencies || []) {
      const depName = dep.replace('.wasm', '');
      if (!contractNames.has(depName)) {
        throw new Error(`Contract ${contract.name} depends on ${depName}, but ${depName} configuration was not found`);
      }
    }
  }
  
  console.log('✅ All contract dependencies validated');
}
