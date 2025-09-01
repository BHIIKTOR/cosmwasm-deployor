import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { UploadResult, InstantiateResult } from "@cosmjs/cosmwasm-stargate";
import { ARTIFACTS_PATH, CHAIN_EXPLORER, DEPLOYMENTS_PATH, getConfig, type ContractConfig } from "./config.js";
import { createWalletAndClient, getAccountBalance, checkNetworkInfo } from "./utils/wallet.js";
import {
  createDeploymentEngine,
  getStorageManager,
  type ContractConfig as CoreContractConfig,
  type DeploymentOptions as CoreDeploymentOptions,
  type ContractDeploymentResult,
  type StorageConfig
} from "./core/index.js";

interface LegacyDeploymentResult {
  contractName: string;
  codeId: number;
  contractAddress: string;
  txHash: string;
  deployedAt: string;
}

/**
 * Convert config format to core format
 */
function convertToCore(config: ContractConfig): CoreContractConfig {
  return {
    name: config.name,
    wasmFile: `${config.name}.wasm`,
    wasmPath: config.wasmPath,
    label: config.label || config.name,
    admin: config.initMsg.admin,
    initMsg: config.initMsg,
    gasLimit: undefined // Will use default
  };
}

/**
 * Deploy contract using unified core system
 */
async function deployContract(
  // biome-ignore lint/suspicious/noExplicitAny: <explanation>
  walletInfo: { address: string; client: any; wallet: any },
  config: ContractConfig,
  gasLimit: number,
  storageConfig: StorageConfig
): Promise<LegacyDeploymentResult> {
  console.log(`\n🚀 Deploying ${config.name}...`);

  // Create deployment engine with properly structured wallet info
  const coreWalletInfo = {
    client: walletInfo.client,
    wallet: walletInfo.wallet,
    address: walletInfo.address
  };
  const deploymentEngine = createDeploymentEngine(coreWalletInfo, "auto", gasLimit);
  
  // Convert config to core format
  const coreConfig = convertToCore(config);
  
  // Prepare deployment options
  const deploymentOptions: CoreDeploymentOptions = {
    storageConfig,
    skipExisting: false,
    forceRedeploy: false,
    dryRun: false,
    continueOnError: false
  };

  // Deploy using core engine
  const result = await deploymentEngine.deployContract(coreConfig, deploymentOptions);
  
  if (result.error) {
    throw new Error(`Deployment failed: ${result.error}`);
  }

  // Store deployment result in unified storage
  const storageManager = getStorageManager(storageConfig);
  await storageManager.storeDeploymentResult(result);

  console.log(`✅ Contract ${config.name} deployed successfully!`);
  console.log(`📍 Address: ${result.address}`);
  console.log(`🆔 Code ID: ${result.codeId}`);

  // Return legacy format for backward compatibility
  return {
    contractName: config.name,
    codeId: result.codeId!,
    contractAddress: result.address!,
    txHash: result.instantiateTxHash!,
    deployedAt: new Date().toISOString(),
  };
}

/**
 * Save legacy deployment results for backward compatibility
 * (Core system already saved to individual storage)
 */
async function saveDeploymentResults(results: LegacyDeploymentResult[]): Promise<void> {
  const deploymentData = {
    network: "thorchain",
    deployedAt: new Date().toISOString(),
    contracts: results,
  };

  try {
    const { writeFile } = await import("node:fs/promises");
    const filePath = join(DEPLOYMENTS_PATH, `deployment-${Date.now()}.json`);
    await writeFile(filePath, JSON.stringify(deploymentData, null, 2));
    console.log(`💾 Legacy deployment results saved to: ${filePath}`);
    console.log(`🔄 Contract details also saved to individual storage system`);
  } catch (error) {
    console.warn("⚠️  Could not save legacy deployment results:", error);
  }
}

async function main(): Promise<void> {
  console.log("🌟 Rujira THORChain Deployment Script");
  console.log("=====================================");

  try {
    // Load configuration
    const config = getConfig();
    console.log(`📋 Deploying to: ${config.network.chainId}`);
    console.log(`🌐 RPC URL: ${config.network.rpc}`);
    console.log(`💰 Gas price: ${config.gasPrice}`);
    console.log(`⛽ Gas limit: ${config.gasLimit}`);

    // Create wallet and client
    const walletInfo = await createWalletAndClient(config.network, config.gasPrice, config.mnemonic);

    // Check network status
    await checkNetworkInfo(walletInfo.client);

    // Check account balance
    await getAccountBalance(walletInfo.client, walletInfo.address);

    // Setup storage config
    const storageConfig: StorageConfig = {
      network: "thorchain",
      baseDir: DEPLOYMENTS_PATH
    };

    const results: LegacyDeploymentResult[] = [];

    // Deploy each contract
    for (const contractConfig of config.contracts) {
      try {
        const result = await deployContract(walletInfo, contractConfig, config.gasLimit, storageConfig);
        results.push(result);
        console.log(`🎉 ${contractConfig.name} deployed successfully!`);
      } catch (error) {
        console.error(`❌ Failed to deploy ${contractConfig.name}:`, error);
        throw error;
      }
    }

    // Save deployment results
    await saveDeploymentResults(results);

    console.log("\n🎊 ALL DEPLOYMENTS COMPLETED SUCCESSFULLY!");
    console.log("==========================================");

    // Summary
    for (const result of results) {
      console.log(`📍 ${result.contractName}: ${result.contractAddress}`);
    }

    console.log(`\n🔗 Explorer: ${CHAIN_EXPLORER}`);

  } catch (error) {
    console.error("\n💥 DEPLOYMENT FAILED");
    console.error("====================");
    console.error(error);
    process.exit(1);
  }
}

// Check if this is being run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(console.error);
}

export { main as deployContracts };
