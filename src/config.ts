import { config } from 'dotenv';
import { join } from 'node:path';
import { loadContractConfigs, sortContractsByDependencies, validateContractDependencies, type ContractConfig as LoadedContractConfig } from './contract-loader.js';

/**
 * Load environment configuration based on ENV variable
 * Usage: ENV=prod npm run deploy-full or ENV=test npm run deploy-full
 */
function loadEnvironmentConfig() {
  const env = process.env.ENV || 'dev';
  const envFile = `.env.${env}`;
  const envPath = process.env.ENVPATH || join(process.cwd(), envFile);

  console.log(`🌍 Loading environment configuration from ${envPath}`);

  // Load the environment file
  const result = config({ path: envPath });

  if (result.error) {
    throw new Error(`Failed to load environment file ${envFile}: ${result.error.message}`);
  }

  console.log(`✅ Loaded configuration: ${envPath}`);
  return env;
}

/**
 * Validate required environment variables
 */
function validateEnvironment() {
  const required = [
    'CHAIN_ID',
    'CHAIN_EXPLORER',
    'RPC_ENDPOINT',
    'API_ENDPOINT',
    'MNEMONIC',
    'DEFAULT_ADDRESS',
    'ARTIFACTS_PATH',
    'CONFIGS_PATH',
    'DEPLOYMENTS_PATH',
    'CONTRACTS_PATH'
  ];

  const missing = required.filter(key => !process.env[key]);

  if (missing.length > 0) {
    console.error('❌ Missing required environment variables:');
    missing.forEach(key => console.error(`   - ${key}`));
    console.error('\nPlease check your .env file or set these variables.');
    process.exit(1);
  }

  // Validate production environment has proper values
  const env = process.env.ENV || 'dev';
  if (env === 'prod') {
    const productionChecks = [
      { key: 'MNEMONIC', value: process.env.MNEMONIC, invalid: 'REPLACE_WITH_PRODUCTION_MNEMONIC_PHRASE' },
      { key: 'DEFAULT_ADDRESS', value: process.env.DEFAULT_ADDRESS, invalid: 'REPLACE_WITH_PRODUCTION_DEFAULT_ADDRESS' }
    ];

    const prodErrors = productionChecks.filter(check => check.value === check.invalid);
    if (prodErrors.length > 0) {
      console.error('❌ Production environment detected but contains placeholder values:');
      prodErrors.forEach(error => console.error(`   - ${error.key}: ${error.invalid}`));
      console.error('\nPlease update .env.prod with real production values.');
      process.exit(1);
    }
  }
}

// Load environment configuration
const currentEnv = loadEnvironmentConfig();
validateEnvironment();

// Export configuration from environment variables
export const CURRENT_ENV = currentEnv;
export const CHAIN_ID = process.env.CHAIN_ID!;
export const CHAIN_EXPLORER = process.env.CHAIN_EXPLORER!;
export const FORK_RPC = process.env.RPC_ENDPOINT!; // Keep existing export name for compatibility
export const FORK_API = process.env.API_ENDPOINT!; // Keep existing export name for compatibility
export const RPC_ENDPOINT = process.env.RPC_ENDPOINT!;
export const API_ENDPOINT = process.env.API_ENDPOINT!;

// Security configuration
export const mnemonic = process.env.MNEMONIC!;
export const defaultAddress = process.env.DEFAULT_ADDRESS!;

// Path configuration
export const ARTIFACTS_PATH = process.env.ARTIFACTS_PATH!;
export const CONFIGS_PATH = process.env.CONFIGS_PATH!;
export const DEPLOYMENTS_PATH = process.env.DEPLOYMENTS_PATH!;
export const CONTRACTS_PATH = process.env.CONTRACTS_PATH!;
export const STRATEGIES_PATH = process.env.STRATEGIES_PATH || './strategies';

// Gas configuration
export const GAS_PRICE = process.env.GAS_PRICE || '0.025uthor';
export const GAS_LIMIT = parseInt(process.env.GAS_LIMIT || '2000000');

// Deployment configuration
export const MAX_RETRIES = parseInt(process.env.MAX_RETRIES || '3');
export const RETRY_DELAY = parseInt(process.env.RETRY_DELAY || '5000');
export const TIMEOUT = parseInt(process.env.TIMEOUT || '30000');

// Deployment configuration - backward compatibility
export const DEPLOYMENT_CONFIG = {
  network: CHAIN_ID,
  chainExplorer: CHAIN_EXPLORER,
  rpc: RPC_ENDPOINT,
  api: API_ENDPOINT,
  mnemonic,
  defaultAddress,
  gasPrice: GAS_PRICE,
  gasLimit: GAS_LIMIT,
  maxRetries: MAX_RETRIES,
  retryDelay: RETRY_DELAY,
  timeout: TIMEOUT
};


// Types
export interface ContractConfig {
  name: string;
  wasmPath: string;
  label: string;
  initMsg: any;
}

export interface NetworkConfig {
  chainId: string;
  rpc: string;
  explorer: string;
}

export interface DeploymentConfig {
  network: NetworkConfig;
  gasPrice: string;
  gasLimit: number;
  mnemonic: string;
  contracts: ContractConfig[];
}

// Main configuration function
export function getConfig(): DeploymentConfig {
  // Load and validate contract configurations from JSON files
  const loadedContracts = loadContractConfigs();
  validateContractDependencies(loadedContracts);
  const sortedContracts = sortContractsByDependencies(loadedContracts);

  // Convert to the expected ContractConfig format
  const contracts: ContractConfig[] = sortedContracts.map(contract => ({
    name: contract.name,
    wasmPath: contract.wasmPath,
    label: contract.label,
    initMsg: contract.initMsg
  }));

  return {
    network: {
      chainId: CHAIN_ID,
      rpc: RPC_ENDPOINT,
      explorer: CHAIN_EXPLORER
    },
    gasPrice: GAS_PRICE,
    gasLimit: GAS_LIMIT,
    mnemonic: mnemonic,
    contracts
  };
}

console.log();
console.log(`🚀 Configuration loaded for environment: ${CURRENT_ENV}`);
console.log(`📡 RPC: ${RPC_ENDPOINT}`);
console.log(`🔑 MNEMONIC: ${mnemonic}`);
console.log(`🌐 Chain: ${CHAIN_ID}`);
console.log(`📁 Artifacts: ${ARTIFACTS_PATH}`);
console.log(`📁 Configs: ${CONFIGS_PATH}`);
console.log(`📁 Deployments: ${DEPLOYMENTS_PATH}`);
console.log(`📁 Contracts: ${CONTRACTS_PATH}`);
console.log(`📁 Strategies: ${STRATEGIES_PATH}`);
console.log('=============================');
console.log();
