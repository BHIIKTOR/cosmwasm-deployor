import {
	DirectSecp256k1HdWallet,
	type DirectSecp256k1HdWalletOptions,
} from "@cosmjs/proto-signing";
import { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { GasPrice } from "@cosmjs/stargate";
import type { NetworkConfig } from "../config.js";
import { stringToPath } from "@cosmjs/crypto";

export interface WalletInfo {
	address: string;
	wallet: DirectSecp256k1HdWallet;
	client: SigningCosmWasmClient;
}

export async function createWalletAndClient(
	config: NetworkConfig,
	gasPrice: string,
	mnemonic: string,
	prefix = process.env.ADDRESS_PREFIX,
): Promise<WalletInfo> {
	console.log("🔧 Creating wallet from mnemonic...");

	let options: Partial<DirectSecp256k1HdWalletOptions> = {
		prefix,
	};

  // NOTE: we will need to add more of this specific paths as we go
  // this pattern is not scalable but ok for now
	if (config.chainId.startsWith("thorchain-stagenet")) {
		const hdPath = stringToPath("m/44'/931'/0'/0/0");
		options = {
			prefix,
			hdPaths: [hdPath],
		};
	}

	// Create wallet from mnemonic
	const wallet = await DirectSecp256k1HdWallet.fromMnemonic(mnemonic, options);

	// Get the first account
	const [account] = await wallet.getAccounts();
	console.log(`✅ Wallet address: ${account.address}`);

	console.log(`🌐 Connecting to ${config.rpc}...`);

	// Create signing client
	const client = await SigningCosmWasmClient.connectWithSigner(
		config.rpc,
		wallet,
		{
			gasPrice: GasPrice.fromString(gasPrice),
		},
	);

	console.log("✅ Connected to network");

	return {
		address: account.address,
		wallet,
		client,
	};
}

export async function getAccountBalance(
	client: SigningCosmWasmClient,
	address: string,
): Promise<void> {
	console.log("💰 Checking account balance...");

	try {
		// Check for main token balance (rune)
		const balance = await client.getBalance(address, "rune");
		console.log(`📊 Account balance: ${balance.amount} ${balance.denom}`);

		// Try to get other balances if available
		try {
			const allBalances = await (client as any).getAllBalances?.(address);
			if (allBalances && allBalances.length > 1) {
				console.log("📊 All balances:", allBalances);
			}
		} catch {
			// Ignore if getAllBalances doesn't exist
		}
	} catch (error) {
		console.warn("⚠️  Could not fetch balance:", error);
	}
}

export async function checkNetworkInfo(
	client: SigningCosmWasmClient,
): Promise<void> {
	console.log("🔍 Checking network status...");

	try {
		const height = await client.getHeight();
		const chainId = await client.getChainId();

		console.log(`📊 Chain ID: ${chainId}`);
		console.log(`📊 Current height: ${height}`);
	} catch (error) {
		console.error("❌ Network check failed:", error);
		throw error;
	}
}
