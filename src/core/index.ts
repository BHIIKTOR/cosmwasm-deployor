/**
 * Core Module Index
 * 
 * Central export point for all core deployment framework components
 */

// Types
export * from "./types.js";

// WASM Loading
export * from "./wasm-loader.js";

// Wallet Management
export * from "./wallet-manager.js";

// Deployment Engine
export * from "./deployment-engine.js";

// Storage Management
export * from "./storage-manager.js";

// Re-export commonly used items with aliases for convenience
export {
  CoreDeploymentEngine as DeploymentEngine,
  createDeploymentEngine
} from "./deployment-engine.js";

export {
  UnifiedStorageManager as StorageManager,
  createStorageManager
} from "./storage-manager.js";

export {
  globalWasmCache as wasmCache
} from "./wasm-loader.js";

export {
  globalWalletManager as walletManager
} from "./wallet-manager.js";

export {
  createWalletAndClient as createWallet,
  validateWalletConnection as validateWallet
} from "./wallet-manager.js";

export {
  loadWasmFile as loadWasm,
  getWasmFileInfo as getWasmInfo
} from "./wasm-loader.js";

export {
  getStorageManager,
  clearStorageManagerCache
} from "./storage-manager.js";
