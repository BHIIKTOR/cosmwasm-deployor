import { readFile, writeFile, mkdir } from "fs/promises";
import { join, dirname } from "path";
import { existsSync } from "fs";

// Storage types for persistent address management
export interface StoredContract {
  name: string;
  wasmFile: string;
  codeId: number;
  address: string;
  txHash: string;
  deployedAt: string;
  initMsg: any;
}

export interface AddressStorage {
  network: string;
  deployedAt: string;
  contracts: Record<string, StoredContract>;
}

/**
 * Load existing deployment state from JSON file
 * Creates empty storage if file doesn't exist
 */
export function loadAddressStorage(filePath: string): AddressStorage {
  try {
    if (!existsSync(filePath)) {
      console.log(`📂 No existing storage found at ${filePath}, creating new storage`);
      return {
        network: "thorchain",
        deployedAt: new Date().toISOString(),
        contracts: {}
      };
    }

    const fileContent = readFileSync(filePath, 'utf-8');
    const storage: AddressStorage = JSON.parse(fileContent);
    console.log(`📂 Loaded storage with ${Object.keys(storage.contracts).length} contracts from ${filePath}`);
    return storage;
  } catch (error) {
    console.warn(`⚠️  Could not load storage from ${filePath}, creating new storage:`, error);
    return {
      network: "thorchain",
      deployedAt: new Date().toISOString(),
      contracts: {}
    };
  }
}

/**
 * Load existing deployment state from JSON file (async version)
 * Creates empty storage if file doesn't exist
 */
export async function loadAddressStorageAsync(filePath: string): Promise<AddressStorage> {
  try {
    if (!existsSync(filePath)) {
      console.log(`📂 No existing storage found at ${filePath}, creating new storage`);
      return {
        network: "thorchain",
        deployedAt: new Date().toISOString(),
        contracts: {}
      };
    }

    const fileContent = await readFile(filePath, 'utf-8');
    const storage: AddressStorage = JSON.parse(fileContent);
    console.log(`📂 Loaded storage with ${Object.keys(storage.contracts).length} contracts from ${filePath}`);
    return storage;
  } catch (error) {
    console.warn(`⚠️  Could not load storage from ${filePath}, creating new storage:`, error);
    return {
      network: "thorchain",
      deployedAt: new Date().toISOString(),
      contracts: {}
    };
  }
}

/**
 * Persist deployment state to JSON file
 * Creates directory if it doesn't exist
 */
export async function saveAddressStorage(storage: AddressStorage, filePath: string): Promise<void> {
  try {
    // Ensure directory exists
    const dir = dirname(filePath);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }

    const jsonContent = JSON.stringify(storage, null, 2);
    await writeFile(filePath, jsonContent, 'utf-8');
    console.log(`💾 Storage saved to ${filePath} with ${Object.keys(storage.contracts).length} contracts`);
  } catch (error) {
    console.error(`❌ Failed to save storage to ${filePath}:`, error);
    throw error;
  }
}

/**
 * Add deployed contract information to storage
 */
export function addContract(storage: AddressStorage, contract: StoredContract): void {
  const key = contract.wasmFile.replace('.wasm', '');
  storage.contracts[key] = contract;
  storage.deployedAt = new Date().toISOString();
  console.log(`📝 Added contract ${contract.name} (${contract.wasmFile}) to storage`);
}

/**
 * Retrieve contract address by WASM filename
 * Supports both 'rujira_fin.wasm' and 'rujira_fin' formats
 */
export function getContractAddress(storage: AddressStorage, wasmFile: string): string | null {
  const key = wasmFile.replace('.wasm', '');
  const contract = storage.contracts[key];
  
  if (!contract) {
    console.warn(`⚠️  Contract not found in storage: ${wasmFile}`);
    return null;
  }
  
  console.log(`📍 Found address for ${wasmFile}: ${contract.address}`);
  return contract.address;
}

/**
 * Retrieve contract code_id by WASM filename
 * Supports both 'rujira_fin.wasm' and 'rujira_fin' formats
 */
export function getContractCodeId(storage: AddressStorage, wasmFile: string): number | null {
  const key = wasmFile.replace('.wasm', '');
  const contract = storage.contracts[key];
  
  if (!contract) {
    console.warn(`⚠️  Contract not found in storage: ${wasmFile}`);
    return null;
  }
  
  console.log(`🆔 Found code_id for ${wasmFile}: ${contract.codeId}`);
  return contract.codeId;
}

/**
 * Get all deployed contracts from storage
 */
export function getAllContracts(storage: AddressStorage): Record<string, StoredContract> {
  return storage.contracts;
}

/**
 * Check if a contract is already deployed
 */
export function isContractDeployed(storage: AddressStorage, wasmFile: string): boolean {
  const key = wasmFile.replace('.wasm', '');
  return key in storage.contracts;
}

/**
 * Remove a contract from storage (useful for redeployment)
 */
export function removeContract(storage: AddressStorage, wasmFile: string): boolean {
  const key = wasmFile.replace('.wasm', '');
  if (key in storage.contracts) {
    delete storage.contracts[key];
    console.log(`🗑️  Removed contract ${wasmFile} from storage`);
    return true;
  }
  return false;
}

/**
 * Get storage summary for display
 */
export function getStorageSummary(storage: AddressStorage): string {
  const contractCount = Object.keys(storage.contracts).length;
  const contractNames = Object.values(storage.contracts).map(c => c.name).join(', ');
  
  return `Network: ${storage.network}, Contracts: ${contractCount} [${contractNames}], Last Updated: ${storage.deployedAt}`;
}

// Need to import readFileSync for synchronous operations
import { readFileSync } from "fs";

/**
 * Generate storage file path based on deployment mode
 * Appends .mock to filename for dry-run deployments
 */
export function generateStoragePath(basePath: string, isDryRun: boolean = false): string {
  if (!isDryRun) {
    return basePath;
  }
  
  const parsedPath = dirname(basePath);
  const filename = basePath.split('/').pop() || 'addresses.json';
  const name = filename.replace('.json', '');
  const mockFilename = `${name}.mock.json`;
  
  return join(parsedPath, mockFilename);
}

/**
 * Load deployment state with automatic path generation for dry-run mode
 * Creates empty storage if file doesn't exist
 */
export function loadAddressStorageWithMode(basePath: string, isDryRun: boolean = false): AddressStorage {
  const filePath = generateStoragePath(basePath, isDryRun);
  return loadAddressStorage(filePath);
}

/**
 * Load deployment state with automatic path generation for dry-run mode (async version)
 * Creates empty storage if file doesn't exist
 */
export async function loadAddressStorageAsyncWithMode(basePath: string, isDryRun: boolean = false): Promise<AddressStorage> {
  const filePath = generateStoragePath(basePath, isDryRun);
  return loadAddressStorageAsync(filePath);
}

/**
 * Save deployment state with automatic path generation for dry-run mode
 * Creates directory if it doesn't exist
 */
export async function saveAddressStorageWithMode(storage: AddressStorage, basePath: string, isDryRun: boolean = false): Promise<void> {
  const filePath = generateStoragePath(basePath, isDryRun);
  return saveAddressStorage(storage, filePath);
}

/**
 * Clean deployment data with various options
 */
export async function cleanDeploymentData(basePath: string, options: {
  cleanAll?: boolean;
  cleanMock?: boolean;
  cleanReal?: boolean;
  contractName?: string;
}): Promise<void> {
  const { cleanAll, cleanMock, cleanReal, contractName } = options;
  
  if (cleanAll) {
    // Clean both real and mock deployments
    await cleanStorageFile(basePath, false);
    await cleanStorageFile(basePath, true);
    console.log('🧹 Cleaned all deployment data (real and mock)');
  } else if (cleanMock) {
    // Clean only mock deployments
    await cleanStorageFile(basePath, true);
    console.log('🧹 Cleaned mock deployment data');
  } else if (cleanReal) {
    // Clean only real deployments
    await cleanStorageFile(basePath, false);
    console.log('🧹 Cleaned real deployment data');
  } else if (contractName) {
    // Clean specific contract from both storages
    await removeContractFromStorage(basePath, false, contractName);
    await removeContractFromStorage(basePath, true, contractName);
    console.log(`🧹 Cleaned contract ${contractName} from both real and mock deployments`);
  }
}

/**
 * Helper function to clean a specific storage file
 */
async function cleanStorageFile(basePath: string, isDryRun: boolean): Promise<void> {
  const filePath = generateStoragePath(basePath, isDryRun);
  
  if (existsSync(filePath)) {
    const emptyStorage: AddressStorage = {
      network: "thorchain",
      deployedAt: new Date().toISOString(),
      contracts: {}
    };
    
    await saveAddressStorage(emptyStorage, filePath);
    console.log(`🗑️  Cleaned storage file: ${filePath}`);
  } else {
    console.log(`📂 No storage file found at: ${filePath}`);
  }
}

/**
 * Helper function to remove specific contract from storage
 */
async function removeContractFromStorage(basePath: string, isDryRun: boolean, contractName: string): Promise<void> {
  const storage = await loadAddressStorageAsyncWithMode(basePath, isDryRun);
  const wasmFile = contractName.endsWith('.wasm') ? contractName : `${contractName}.wasm`;
  
  if (removeContract(storage, wasmFile)) {
    await saveAddressStorageWithMode(storage, basePath, isDryRun);
    const mode = isDryRun ? 'mock' : 'real';
    console.log(`🗑️  Removed ${contractName} from ${mode} deployment storage`);
  }
}
