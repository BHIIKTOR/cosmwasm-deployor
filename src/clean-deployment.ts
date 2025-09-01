import { cleanDeploymentData } from "./address-storage.js";
import { existsSync } from "fs";
import { DEPLOYMENTS_PATH } from "./config.js";
import path from "path";

/**
 * CLI interface for cleaning deployment data
 */
export async function main(): Promise<void> {
  const args = process.argv.slice(2);
  
  // Parse command line arguments
  const storagePathArg = args.find(arg => arg.startsWith('--storage-path='));
  const contractArg = args.find(arg => arg.startsWith('--clean-contract='));
  const cleanAllFlag = args.includes('--clean-all');
  const cleanMockFlag = args.includes('--clean-mock');
  const cleanRealFlag = args.includes('--clean-real');
  const helpFlag = args.includes('--help') || args.includes('-h');
  
  if (helpFlag) {
    console.log(`
🧹 Rujira Deployment Cleaner Tool

Usage:
  tsx src/clean-deployment.ts [options]

Options:
  --storage-path=<path>     Path to address storage file (default: ./deployed/addresses.json)
  --clean-all              Clean all deployment data (both real and mock)
  --clean-mock             Clean only mock/dry-run deployment data
  --clean-real             Clean only real deployment data  
  --clean-contract=<name>   Clean specific contract (e.g., rujira_fin.wasm)
  --help, -h               Show this help message

Examples:
  # Clean all deployment data
  tsx src/clean-deployment.ts --clean-all
  
  # Clean only mock deployments
  tsx src/clean-deployment.ts --clean-mock
  
  # Clean only real deployments
  tsx src/clean-deployment.ts --clean-real
  
  # Clean specific contract from all deployments
  tsx src/clean-deployment.ts --clean-contract=rujira_fin.wasm --clean-all
  
  # Clean specific contract from mock deployments only
  tsx src/clean-deployment.ts --clean-contract=rujira_ghost_registry.wasm --clean-mock
  
  # Use custom storage path
  tsx src/clean-deployment.ts --storage-path=./custom/path/addresses.json --clean-all

Notes:
  - If no specific clean option is provided, --clean-all is assumed
  - Contract names should include the .wasm extension
  - Mock deployments are stored in files with .mock suffix (e.g., addresses.mock.json)
  - Real deployments are stored in the base file (e.g., addresses.json)
`);
    return;
  }
  
  // Determine storage path
  const storagePath = storagePathArg ? storagePathArg.split('=')[1] : path.join(DEPLOYMENTS_PATH, 'addresses.json');
  
  // Determine contract to clean (if specified)
  const contractName = contractArg ? contractArg.split('=')[1] : undefined;
  
  // Validate contract name format if provided
  if (contractName && !contractName.endsWith('.wasm')) {
    console.error("❌ Contract name must include .wasm extension");
    console.log("Example: --clean-contract=rujira_fin.wasm");
    process.exit(1);
  }
  
  // Determine cleaning mode
  let cleanAll = cleanAllFlag;
  let cleanMock = cleanMockFlag;
  let cleanReal = cleanRealFlag;
  
  // If no specific flag is provided, default to clean all
  if (!cleanMock && !cleanReal && !cleanAll) {
    cleanAll = true;
  }
  
  // Validate that storage path exists (for real deployments)
  if ((cleanReal || cleanAll) && !existsSync(storagePath)) {
    console.warn(`⚠️  Storage file not found: ${storagePath}`);
    console.log("This may be normal if no real deployments have been made yet.");
  }
  
  console.log("🧹 CLEANING DEPLOYMENT DATA");
  console.log("===========================");
  console.log(`📂 Storage path: ${storagePath}`);
  
  if (contractName) {
    console.log(`🎯 Target contract: ${contractName}`);
  } else {
    console.log(`🎯 Target: All contracts`);
  }
  
  console.log(`🔍 Cleaning mode: ${cleanAll ? 'All' : (cleanMock && cleanReal ? 'Mock + Real' : cleanMock ? 'Mock only' : 'Real only')}`);
  console.log("");
  
  try {
    // Prepare cleaning options
    const options = {
      cleanAll,
      cleanMock,
      cleanReal,
      contractName
    };
    
    await cleanDeploymentData(storagePath, options);
    
    console.log("\n✅ CLEANING COMPLETED SUCCESSFULLY");
    console.log("==================================");
    
    if (contractName) {
      console.log(`🗑️  Successfully cleaned contract: ${contractName}`);
    } else {
      console.log(`🗑️  Successfully cleaned all deployment data`);
    }
    
  } catch (error) {
    console.error("\n💥 CLEANING FAILED");
    console.error("==================");
    console.error(error);
    process.exit(1);
  }
}

// Check if this is being run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(console.error);
}
