import { readFile, writeFile, mkdir, readdir, stat } from "fs/promises";
import { join, dirname, basename } from "path";
import { existsSync } from "fs";

/**
 * Deployment phases for incremental contract management
 */
export enum DeploymentPhase {
  UPLOADED = "uploaded",      // Code uploaded, has code_id
  INSTANTIATED = "instantiated"  // Contract instantiated, has address
}

/**
 * Individual contract storage structure
 */
export interface IndividualContractStorage {
  // Contract metadata
  name: string;
  wasmFile: string;
  network: string;

  // Deployment phase tracking
  phase: DeploymentPhase;

  // Upload phase data
  codeId?: number;
  uploadTxHash?: string;
  uploadedAt?: string;

  // Instantiation phase data
  address?: string;
  instantiateTxHash?: string;
  instantiatedAt?: string;
  initMsg?: any;

  // Additional metadata
  label?: string;
  admin?: string;
  wasmChecksum?: string;
  lastUpdated: string;
}

/**
 * Contract discovery and listing
 */
export interface ContractSummary {
  contractName: string;
  wasmFile: string;
  phase: DeploymentPhase;
  codeId?: number;
  address?: string;
  lastUpdated: string;
  filePath: string;
}

/**
 * Storage configuration
 */
export interface StorageConfig {
  baseDir: string;      // e.g., "./deployed" or from DEPLOYMENTS_PATH
  network: string;      // e.g., "thorchain"
  isDryRun?: boolean;   // Append .mock to filenames
}

/**
 * Generate storage file path for individual contract
 */
export function generateContractStoragePath(
  config: StorageConfig,
  contractName: string
): string {
  const cleanName = contractName.replace('.wasm', '');
  const fileName = `${cleanName}.json`;
  return join(config.baseDir, fileName);
}

/**
 * Load individual contract storage
 * Creates empty storage if file doesn't exist
 */
export async function loadContractStorage(
  config: StorageConfig,
  contractName: string
): Promise<IndividualContractStorage | null> {
  const filePath = generateContractStoragePath(config, contractName);

  try {
    if (!existsSync(filePath)) {
      console.log(`📂 No storage found for ${contractName} at ${filePath}`);
      return null;
    }

    const fileContent = await readFile(filePath, 'utf-8');
    const storage: IndividualContractStorage = JSON.parse(fileContent);

    console.log(`📂 Loaded ${contractName} storage (phase: ${storage.phase}) from ${filePath}`);
    return storage;
  } catch (error) {
    console.warn(`⚠️  Could not load storage for ${contractName} from ${filePath}:`, error);
    return null;
  }
}

/**
 * Save individual contract storage
 * Creates directory if it doesn't exist
 */
export async function saveContractStorage(
  config: StorageConfig,
  storage: IndividualContractStorage
): Promise<void> {
  const filePath = generateContractStoragePath(config, storage.wasmFile);

  try {
    // Ensure directory exists
    const dir = dirname(filePath);
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }

    // Update timestamp
    storage.lastUpdated = new Date().toISOString();

    const jsonContent = JSON.stringify(storage, null, 2);
    await writeFile(filePath, jsonContent, 'utf-8');

    console.log(`💾 Saved ${storage.name} storage (phase: ${storage.phase}) to ${filePath}`);
  } catch (error) {
    console.error(`❌ Failed to save storage for ${storage.name} to ${filePath}:`, error);
    throw error;
  }
}

/**
 * Create new contract storage in UPLOADED phase
 */
export async function createUploadedContract(
  config: StorageConfig,
  contractName: string,
  wasmFile: string,
  codeId: number,
  uploadTxHash: string,
  options: {
    label?: string;
    admin?: string;
    wasmChecksum?: string;
  } = {}
): Promise<IndividualContractStorage> {
  const storage: IndividualContractStorage = {
    name: contractName,
    wasmFile,
    network: config.network,
    phase: DeploymentPhase.UPLOADED,
    codeId,
    uploadTxHash,
    uploadedAt: new Date().toISOString(),
    label: options.label,
    admin: options.admin,
    wasmChecksum: options.wasmChecksum,
    lastUpdated: new Date().toISOString()
  };

  await saveContractStorage(config, storage);
  console.log(`🆔 Created uploaded contract storage: ${contractName} (code_id: ${codeId})`);

  return storage;
}

/**
 * Update contract storage to INSTANTIATED phase
 */
export async function updateToInstantiated(
  config: StorageConfig,
  contractName: string,
  address: string,
  instantiateTxHash: string,
  initMsg: any
): Promise<IndividualContractStorage> {
  const storage = await loadContractStorage(config, contractName);

  if (!storage) {
    throw new Error(`Contract ${contractName} not found in storage. Must upload first.`);
  }

  // Handle idempotent case: contract is already instantiated
  if (storage.phase === DeploymentPhase.INSTANTIATED) {
    console.log(`✅ Contract ${contractName} is already instantiated (address: ${storage.address})`);
    
    // Update fields if they differ (in case of re-deployment with different values)
    let updated = false;
    if (storage.address !== address) {
      storage.address = address;
      updated = true;
    }
    if (storage.instantiateTxHash !== instantiateTxHash) {
      storage.instantiateTxHash = instantiateTxHash;
      updated = true;
    }
    
    if (updated) {
      storage.instantiatedAt = new Date().toISOString();
      storage.initMsg = initMsg;
      await saveContractStorage(config, storage);
      console.log(`🔄 Updated instantiated contract ${contractName} with new values`);
    }
    
    return storage;
  }

  if (storage.phase !== DeploymentPhase.UPLOADED) {
    throw new Error(`Contract ${contractName} is in phase ${storage.phase}, expected ${DeploymentPhase.UPLOADED}`);
  }

  // Update to instantiated phase
  storage.phase = DeploymentPhase.INSTANTIATED;
  storage.address = address;
  storage.instantiateTxHash = instantiateTxHash;
  storage.instantiatedAt = new Date().toISOString();
  storage.initMsg = initMsg;

  await saveContractStorage(config, storage);
  console.log(`🏠 Updated ${contractName} to instantiated phase (address: ${address})`);

  return storage;
}

/**
 * List all deployed contracts
 */
export async function listAllContracts(config: StorageConfig): Promise<ContractSummary[]> {
  const contracts: ContractSummary[] = [];

  try {
    if (!existsSync(config.baseDir)) {
      console.log(`📂 Storage directory ${config.baseDir} doesn't exist`);
      return contracts;
    }

    const files = await readdir(config.baseDir);
    const suffix = config.isDryRun ? '.mock.json' : '.json';
    const jsonFiles = files.filter(f => f.endsWith(suffix));

    for (const file of jsonFiles) {
      const filePath = join(config.baseDir, file);

      try {
        const fileContent = await readFile(filePath, 'utf-8');
        const storage: IndividualContractStorage = JSON.parse(fileContent);

        contracts.push({
          contractName: storage.name,
          wasmFile: storage.wasmFile,
          phase: storage.phase,
          codeId: storage.codeId,
          address: storage.address,
          lastUpdated: storage.lastUpdated,
          filePath
        });
      } catch (error) {
        console.warn(`⚠️  Could not parse contract file ${file}:`, error);
      }
    }

    console.log(`📋 Found ${contracts.length} contracts in storage`);
    return contracts;
  } catch (error) {
    console.warn(`⚠️  Could not list contracts from ${config.baseDir}:`, error);
    return contracts;
  }
}

/**
 * Get contract by name/wasm file
 */
export async function getContract(
  config: StorageConfig,
  contractIdentifier: string
): Promise<IndividualContractStorage | null> {
  // Try both with and without .wasm extension
  const contractName = contractIdentifier.replace('.wasm', '');

  let storage = await loadContractStorage(config, contractName);
  if (!storage) {
    storage = await loadContractStorage(config, `${contractName}.wasm`);
  }

  return storage;
}

/**
 * Delete contract storage
 */
export async function deleteContract(
  config: StorageConfig,
  contractName: string
): Promise<boolean> {
  const filePath = generateContractStoragePath(config, contractName);

  try {
    if (!existsSync(filePath)) {
      console.log(`📂 No storage file found for ${contractName} at ${filePath}`);
      return false;
    }

    // Remove the file
    const { unlink } = await import("fs/promises");
    await unlink(filePath);

    console.log(`🗑️  Deleted contract storage: ${contractName}`);
    return true;
  } catch (error) {
    console.error(`❌ Failed to delete storage for ${contractName}:`, error);
    return false;
  }
}

/**
 * Check if contract exists and get its phase
 */
export async function getContractPhase(
  config: StorageConfig,
  contractName: string
): Promise<DeploymentPhase | null> {
  const storage = await loadContractStorage(config, contractName);
  return storage ? storage.phase : null;
}

/**
 * Get contract address (only for instantiated contracts)
 */
export async function getContractAddress(
  config: StorageConfig,
  contractName: string
): Promise<string | null> {
  const storage = await loadContractStorage(config, contractName);

  if (!storage) {
    console.warn(`⚠️  Contract ${contractName} not found in storage`);
    return null;
  }

  if (storage.phase !== DeploymentPhase.INSTANTIATED || !storage.address) {
    console.warn(`⚠️  Contract ${contractName} is not instantiated or missing address`);
    return null;
  }

  console.log(`📍 Found address for ${contractName}: ${storage.address}`);
  return storage.address;
}

/**
 * Get contract code_id (for uploaded or instantiated contracts)
 */
export async function getContractCodeId(
  config: StorageConfig,
  contractName: string
): Promise<number | null> {
  const storage = await loadContractStorage(config, contractName);

  if (!storage || !storage.codeId) {
    console.warn(`⚠️  Contract ${contractName} not found or missing code_id`);
    return null;
  }

  console.log(`🆔 Found code_id for ${contractName}: ${storage.codeId}`);
  return storage.codeId;
}

/**
 * Clean all contracts or specific contract
 */
export async function cleanContracts(
  config: StorageConfig,
  options: {
    contractName?: string;
    phase?: DeploymentPhase;
    all?: boolean;
  } = {}
): Promise<void> {
  const { contractName, phase, all } = options;

  if (contractName) {
    // Clean specific contract
    const deleted = await deleteContract(config, contractName);
    if (deleted) {
      console.log(`🧹 Cleaned contract: ${contractName}`);
    } else {
      console.log(`📂 No storage found for contract: ${contractName}`);
    }
    return;
  }

  if (all) {
    // Clean all contracts
    const contracts = await listAllContracts(config);
    let cleaned = 0;

    for (const contract of contracts) {
      const deleted = await deleteContract(config, contract.wasmFile);
      if (deleted) cleaned++;
    }

    console.log(`🧹 Cleaned ${cleaned} contracts`);
    return;
  }

  if (phase) {
    // Clean contracts in specific phase
    const contracts = await listAllContracts(config);
    const toClean = contracts.filter(c => c.phase === phase);
    let cleaned = 0;

    for (const contract of toClean) {
      const deleted = await deleteContract(config, contract.wasmFile);
      if (deleted) cleaned++;
    }

    console.log(`🧹 Cleaned ${cleaned} contracts in phase: ${phase}`);
    return;
  }

  console.log("❓ No cleaning action specified. Use contractName, phase, or all options.");
}

/**
 * Get storage summary for display
 */
export async function getStorageSummary(config: StorageConfig): Promise<string> {
  const contracts = await listAllContracts(config);

  const uploaded = contracts.filter(c => c.phase === DeploymentPhase.UPLOADED).length;
  const instantiated = contracts.filter(c => c.phase === DeploymentPhase.INSTANTIATED).length;
  const total = contracts.length;

  const mode = config.isDryRun ? " (dry-run)" : "";

  return `Network: ${config.network}${mode}, Total: ${total}, Uploaded: ${uploaded}, Instantiated: ${instantiated}`;
}

/**
 * Migration helper: convert old monolithic storage to individual files
 */
export async function migrateFromMonolithicStorage(
  legacyStoragePath: string,
  config: StorageConfig
): Promise<void> {
  console.log("🔄 Starting migration from monolithic storage...");

  try {
    if (!existsSync(legacyStoragePath)) {
      console.log("📂 No legacy storage file found, skipping migration");
      return;
    }

    const legacyContent = await readFile(legacyStoragePath, 'utf-8');
    const legacyStorage = JSON.parse(legacyContent);

    let migrated = 0;

    for (const [key, contract] of Object.entries(legacyStorage.contracts || {})) {
      const legacyContract = contract as any;

      const individualStorage: IndividualContractStorage = {
        name: legacyContract.name,
        wasmFile: legacyContract.wasmFile,
        network: config.network,
        phase: DeploymentPhase.INSTANTIATED, // Legacy contracts are assumed instantiated
        codeId: legacyContract.codeId,
        address: legacyContract.address,
        instantiateTxHash: legacyContract.txHash,
        instantiatedAt: legacyContract.deployedAt,
        initMsg: legacyContract.initMsg,
        lastUpdated: new Date().toISOString()
      };

      await saveContractStorage(config, individualStorage);
      migrated++;
    }

    console.log(`✅ Migrated ${migrated} contracts to individual storage`);
  } catch (error) {
    console.error("❌ Migration failed:", error);
    throw error;
  }
}
