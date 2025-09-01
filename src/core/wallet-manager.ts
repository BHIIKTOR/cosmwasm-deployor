/**
 * Unified Wallet Management
 * 
 * This module consolidates wallet and client creation logic that was duplicated across
 * deployment-manager.ts, waterfall-deploy.ts, deploy-strategy.ts, and deploy.ts
 */

import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { GasPrice } from "@cosmjs/stargate";
import type { WalletInfo, NetworkConfig } from "./types.js";

/**
 * Enhanced wallet creation options
 */
export interface WalletCreationOptions {
  prefix?: string;
  gasPrice?: string;
  gasMultiplier?: number;
  clientTimeout?: number;
  logConnection?: boolean;
}

/**
 * Wallet validation result
 */
export interface WalletValidationResult {
  valid: boolean;
  address?: string;
  balance?: string;
  chainId?: string;
  height?: number;
  error?: string;
}

/**
 * Create wallet and client from mnemonic
 * 
 * @param config - Network configuration
 * @param mnemonic - Mnemonic phrase for wallet creation
 * @param options - Additional wallet creation options
 * @returns Promise resolving to wallet info with client
 */
export async function createWalletAndClient(
  config: NetworkConfig,
  mnemonic: string,
  options: WalletCreationOptions = {}
): Promise<WalletInfo> {
  const {
    prefix = "thor",
    gasPrice = config.gasPrice || "0.02rune",
    gasMultiplier = 1.3,
    clientTimeout = 30000,
    logConnection = true
  } = options;

  if (logConnection) {
    console.log("🔧 Creating wallet from mnemonic...");
  }

  try {
    // Create wallet from mnemonic
    const wallet = await DirectSecp256k1HdWallet.fromMnemonic(
      mnemonic,
      { prefix }
    );

    // Get the first account
    const [account] = await wallet.getAccounts();
    if (logConnection) {
      console.log(`✅ Wallet address: ${account.address}`);
    }

    if (logConnection) {
      console.log(`🌐 Connecting to ${config.rpc}...`);
    }

    // Create signing client with enhanced options
    const clientOptions = {
      gasPrice: GasPrice.fromString(gasPrice),
      gasLimits: {
        upload: 3000000,
        init: 500000,
        exec: 200000,
        migrate: 600000,
        send: 80000,
        delegate: 250000,
        undelegate: 250000,
        redelegate: 300000,
        // Add custom gas limits for CosmWasm operations
        storeCode: 3000000,
        instantiate: 500000,
        execute: 200000,
      },
      broadcastTimeoutMs: clientTimeout,
      broadcastPollIntervalMs: 3000,
    };

    const client = await SigningCosmWasmClient.connectWithSigner(
      config.rpc,
      wallet,
      clientOptions
    );

    if (logConnection) {
      console.log("✅ Connected to network");
    }

    return {
      address: account.address,
      wallet,
      client,
    };

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (logConnection) {
      console.error(`❌ Failed to create wallet and client: ${errorMessage}`);
    }
    throw new Error(`Wallet creation failed: ${errorMessage}`);
  }
}

/**
 * Validate wallet connection and network status
 * 
 * @param walletInfo - Wallet information to validate
 * @param config - Network configuration for validation
 * @param logValidation - Whether to log validation steps
 * @returns Promise resolving to validation result
 */
export async function validateWalletConnection(
  walletInfo: WalletInfo,
  config: NetworkConfig,
  logValidation = true
): Promise<WalletValidationResult> {
  if (logValidation) {
    console.log("🔍 Validating wallet connection...");
  }

  try {
    // Check network connection
    const chainId = await walletInfo.client.getChainId();
    const height = await walletInfo.client.getHeight();

    if (logValidation) {
      console.log(`📊 Chain ID: ${chainId}`);
      console.log(`📊 Current height: ${height}`);
    }

    // Validate chain ID matches expected
    if (config.chainId && chainId !== config.chainId) {
      return {
        valid: false,
        error: `Chain ID mismatch. Expected: ${config.chainId}, Got: ${chainId}`
      };
    }

    // Check account balance
    let balance = "unknown";
    try {
      const balanceResult = await walletInfo.client.getBalance(walletInfo.address, "rune");
      balance = `${balanceResult.amount} ${balanceResult.denom}`;
      
      if (logValidation) {
        console.log(`💰 Account balance: ${balance}`);
      }
    } catch (error) {
      if (logValidation) {
        console.warn("⚠️  Could not fetch balance:", error);
      }
    }

    if (logValidation) {
      console.log("✅ Wallet validation successful");
    }

    return {
      valid: true,
      address: walletInfo.address,
      balance,
      chainId,
      height
    };

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    
    if (logValidation) {
      console.error(`❌ Wallet validation failed: ${errorMessage}`);
    }

    return {
      valid: false,
      error: errorMessage
    };
  }
}

/**
 * Get detailed account information
 * 
 * @param walletInfo - Wallet information
 * @param logInfo - Whether to log account info
 * @returns Promise resolving to account details
 */
export async function getAccountInfo(
  walletInfo: WalletInfo,
  logInfo = true
): Promise<{
  address: string;
  balances: Array<{ denom: string; amount: string }>;
  accountNumber?: number;
  sequence?: number;
}> {
  if (logInfo) {
    console.log("📋 Fetching account information...");
  }

  try {
    // Get all balances
    const allBalances = await (walletInfo.client as any).getAllBalances?.(walletInfo.address) || [];
    
    // Try to get account details
    let accountNumber: number | undefined;
    let sequence: number | undefined;
    
    try {
      const account = await walletInfo.client.getAccount(walletInfo.address);
      if (account) {
        accountNumber = account.accountNumber;
        sequence = account.sequence;
      }
    } catch (error) {
      // Account might not exist yet if no transactions
      if (logInfo) {
        console.log("ℹ️  Account not found on chain (no prior transactions)");
      }
    }

    if (logInfo) {
      console.log(`📊 Address: ${walletInfo.address}`);
      console.log(`📊 Balances:`, allBalances);
      if (accountNumber !== undefined) {
        console.log(`📊 Account Number: ${accountNumber}`);
        console.log(`📊 Sequence: ${sequence}`);
      }
    }

    return {
      address: walletInfo.address,
      balances: allBalances,
      accountNumber,
      sequence
    };

  } catch (error) {
    if (logInfo) {
      console.error("❌ Failed to fetch account info:", error);
    }
    throw error;
  }
}

/**
 * Create multiple wallets for testing or multi-account deployments
 * 
 * @param config - Network configuration
 * @param mnemonics - Array of mnemonic phrases
 * @param options - Wallet creation options
 * @returns Promise resolving to array of wallet info
 */
export async function createMultipleWallets(
  config: NetworkConfig,
  mnemonics: string[],
  options: WalletCreationOptions = {}
): Promise<WalletInfo[]> {
  const { logConnection = true } = options;
  
  if (logConnection) {
    console.log(`🔧 Creating ${mnemonics.length} wallets...`);
  }

  const walletPromises = mnemonics.map(async (mnemonic, index) => {
    const walletOptions = {
      ...options,
      logConnection: logConnection && index === 0 // Only log for first wallet to reduce noise
    };
    
    try {
      const walletInfo = await createWalletAndClient(config, mnemonic, walletOptions);
      if (logConnection && index > 0) {
        console.log(`✅ Wallet ${index + 1} created: ${walletInfo.address}`);
      }
      return walletInfo;
    } catch (error) {
      console.error(`❌ Failed to create wallet ${index + 1}:`, error);
      throw error;
    }
  });

  return Promise.all(walletPromises);
}

/**
 * Wallet management utility class
 */
export class WalletManager {
  private wallets: Map<string, WalletInfo> = new Map();
  private defaultWallet?: string;

  /**
   * Add a wallet to the manager
   */
  addWallet(name: string, walletInfo: WalletInfo, setAsDefault = false): void {
    this.wallets.set(name, walletInfo);
    if (setAsDefault || !this.defaultWallet) {
      this.defaultWallet = name;
    }
  }

  /**
   * Get wallet by name
   */
  getWallet(name?: string): WalletInfo | undefined {
    if (name) {
      return this.wallets.get(name);
    }
    if (this.defaultWallet) {
      return this.wallets.get(this.defaultWallet);
    }
    return undefined;
  }

  /**
   * Get default wallet
   */
  getDefaultWallet(): WalletInfo | undefined {
    return this.defaultWallet ? this.wallets.get(this.defaultWallet) : undefined;
  }

  /**
   * List all wallet names
   */
  listWallets(): string[] {
    return Array.from(this.wallets.keys());
  }

  /**
   * Remove wallet
   */
  removeWallet(name: string): boolean {
    const removed = this.wallets.delete(name);
    if (this.defaultWallet === name) {
      this.defaultWallet = this.wallets.size > 0 ? this.wallets.keys().next().value : undefined;
    }
    return removed;
  }

  /**
   * Clear all wallets
   */
  clear(): void {
    this.wallets.clear();
    this.defaultWallet = undefined;
  }

  /**
   * Get wallet count
   */
  size(): number {
    return this.wallets.size;
  }

  /**
   * Validate all wallets
   */
  async validateAllWallets(config: NetworkConfig): Promise<Map<string, WalletValidationResult>> {
    const results = new Map<string, WalletValidationResult>();
    
    for (const [name, walletInfo] of this.wallets) {
      const result = await validateWalletConnection(walletInfo, config, false);
      results.set(name, result);
    }
    
    return results;
  }
}

/**
 * Global wallet manager instance
 */
export const globalWalletManager = new WalletManager();
