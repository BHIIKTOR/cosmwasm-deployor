import { promises as fs } from "fs";
import path from "path";
import { CosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";

import {
	IndividualContractStorage,
	DeploymentPhase,
	StorageConfig,
	loadContractStorage,
} from "./individual-storage.js";
import {
	DeploymentManager,
	ContractDeploymentConfig,
	DeploymentOptions,
	BatchDeploymentResult,
} from "./deployment-manager.js";
import { TypedInitMsgManager, TypedInitMsgConfig } from "./typed-init-msg.js";
import { createWalletAndClient, WalletInfo } from "./utils/wallet.js";
import { 
	createPlaceholderResolver, 
	PlaceholderContext,
	PlaceholderResolver 
} from "./core/placeholder-resolver.js";

// Dependency graph interfaces
export interface ContractDependency {
	contractName: string;
	paramPath: string; // JSON path where the dependency address should be injected
	isOptional?: boolean;
}

export interface WaterfallContractConfig {
	contractName: string;
	wasmFileName: string;
	priority: number; // Lower numbers deploy first
	dependencies: ContractDependency[];
	initConfigPath?: string; // Path to init config JSON file
	label?: string;
	uploadOnly?: boolean; // If true, only upload the contract without instantiating
}

export interface WaterfallDeploymentConfig {
	contracts: WaterfallContractConfig[];
	artifactsDir: string;
	configsDir: string;
	schemasDir: string;
	storageConfig: StorageConfig;
	deploymentOptions?: DeploymentOptions;
}

export interface DependencyResolutionResult {
	deploymentOrder: WaterfallContractConfig[];
	dependencyMap: Map<string, ContractDependency[]>;
	circularDependencies: string[][];
}

export interface WaterfallDeploymentResult {
	totalContracts: number;
	successful: number;
	failed: number;
	results: Map<
		string,
		{
			success: boolean;
			contract?: IndividualContractStorage;
			error?: string;
			dependencies?: string[];
		}
	>;
	deploymentOrder: string[];
	executionTime: number;
}

export class WaterfallDeploymentManager {
	private deploymentManager: DeploymentManager;
	private typedInitMsgManager: TypedInitMsgManager;
	private config: WaterfallDeploymentConfig;
	private walletInfo: WalletInfo;

	constructor(
		walletInfo: WalletInfo,
		config: WaterfallDeploymentConfig,
	) {
		this.config = config;
		this.walletInfo = walletInfo;
		// DeploymentManager expects walletInfo object with client and wallet
		this.deploymentManager = new DeploymentManager(walletInfo);
		this.typedInitMsgManager = new TypedInitMsgManager();
	}

	/**
	 * Analyze contract dependencies and determine deployment order
	 */
	async resolveDependencies(): Promise<DependencyResolutionResult> {
		const contracts = [...this.config.contracts];
		const dependencyMap = new Map<string, ContractDependency[]>();
		const circularDependencies: string[][] = [];

		// Build dependency map
		for (const contract of contracts) {
			dependencyMap.set(contract.contractName, contract.dependencies);
		}

		// Check for circular dependencies using DFS
		const visited = new Set<string>();
		const recursionStack = new Set<string>();

		const detectCircularDependency = (
			contractName: string,
			path: string[],
		): string[] | null => {
			if (recursionStack.has(contractName)) {
				const circularStart = path.indexOf(contractName);
				return path.slice(circularStart).concat([contractName]);
			}

			if (visited.has(contractName)) {
				return null;
			}

			visited.add(contractName);
			recursionStack.add(contractName);

			const dependencies = dependencyMap.get(contractName) || [];
			for (const dep of dependencies) {
				if (!dep.isOptional) {
					const circular = detectCircularDependency(dep.contractName, [
						...path,
						contractName,
					]);
					if (circular) {
						circularDependencies.push(circular);
					}
				}
			}

			recursionStack.delete(contractName);
			return null;
		};

		for (const contract of contracts) {
			if (!visited.has(contract.contractName)) {
				detectCircularDependency(contract.contractName, []);
			}
		}

		// Sort contracts by priority and dependencies
		const deploymentOrder = this.calculateDeploymentOrder(
			contracts,
			dependencyMap,
		);

		return {
			deploymentOrder,
			dependencyMap,
			circularDependencies,
		};
	}

	/**
	 * Calculate optimal deployment order using topological sort with priority
	 */
	private calculateDeploymentOrder(
		contracts: WaterfallContractConfig[],
		dependencyMap: Map<string, ContractDependency[]>,
	): WaterfallContractConfig[] {
		const contractMap = new Map<string, WaterfallContractConfig>();
		const inDegree = new Map<string, number>();
		const adjList = new Map<string, string[]>();

		// Initialize maps
		for (const contract of contracts) {
			contractMap.set(contract.contractName, contract);
			inDegree.set(contract.contractName, 0);
			adjList.set(contract.contractName, []);
		}

		// Build adjacency list and calculate in-degrees
		for (const contract of contracts) {
			const dependencies = dependencyMap.get(contract.contractName) || [];
			for (const dep of dependencies) {
				if (!dep.isOptional && contractMap.has(dep.contractName)) {
					adjList.get(dep.contractName)!.push(contract.contractName);
					inDegree.set(
						contract.contractName,
						inDegree.get(contract.contractName)! + 1,
					);
				}
			}
		}

		const result: WaterfallContractConfig[] = [];
		const queue: WaterfallContractConfig[] = [];

		// Find all contracts with no dependencies and sort by priority
		for (const contract of contracts) {
			if (inDegree.get(contract.contractName) === 0) {
				queue.push(contract);
			}
		}

		queue.sort((a, b) => a.priority - b.priority);

		while (queue.length > 0) {
			const current = queue.shift()!;
			result.push(current);

			// Process dependent contracts
			const dependents = adjList.get(current.contractName) || [];
			const newlyAvailable: WaterfallContractConfig[] = [];

			for (const dependentName of dependents) {
				const newInDegree = inDegree.get(dependentName)! - 1;
				inDegree.set(dependentName, newInDegree);

				if (newInDegree === 0) {
					newlyAvailable.push(contractMap.get(dependentName)!);
				}
			}

			// Sort newly available contracts by priority and add to queue
			newlyAvailable.sort((a, b) => a.priority - b.priority);
			queue.push(...newlyAvailable);
		}

		return result;
	}

	/**
	 * Deploy all contracts in waterfall order
	 */
	async deployAll(): Promise<WaterfallDeploymentResult> {
		const startTime = Date.now();
		console.log("🌊 Starting waterfall deployment...\n");

		// Resolve dependencies first
		const { deploymentOrder, circularDependencies } =
			await this.resolveDependencies();

		if (circularDependencies.length > 0) {
			throw new Error(
				`Circular dependencies detected: ${circularDependencies.map((cycle) => cycle.join(" -> ")).join("; ")}`,
			);
		}

		console.log("📋 Deployment order resolved:");
		deploymentOrder.forEach((contract, index) => {
			console.log(
				`  ${index + 1}. ${contract.contractName} (priority: ${contract.priority})`,
			);
		});
		console.log();

		const results = new Map<
			string,
			{
				success: boolean;
				contract?: IndividualContractStorage;
				error?: string;
				dependencies?: string[];
			}
		>();

		let successful = 0;
		let failed = 0;

		// Deploy contracts one by one in order
		for (const contractConfig of deploymentOrder) {
			console.log(`🚀 Deploying ${contractConfig.contractName}...`);

			try {
				const deploymentConfig =
					await this.prepareDeploymentConfig(contractConfig);

				// Deploy the contract with individual uploadOnly override
  			const deploymentOptions: DeploymentOptions = {
					...(this.config.deploymentOptions || {}),
					storageConfig: this.config.storageConfig, // Ensure storageConfig is always set and not overridden
					// Override uploadOnly from individual contract config if specified
					uploadOnly: contractConfig.uploadOnly !== undefined ? contractConfig.uploadOnly : (this.config.deploymentOptions?.uploadOnly || false)
				};

				if (contractConfig.uploadOnly) {
					console.log(`📤 Contract ${contractConfig.contractName} marked as upload-only`);
				}

				const deploymentResult = await this.deploymentManager.deployContract(
					deploymentConfig,
					deploymentOptions,
				);

				// Check if deployment was successful (address for full deployment, or codeId for uploadOnly)
				const isSuccessful = !deploymentResult.error && (
					deploymentResult.address || // Full deployment success
					(contractConfig.uploadOnly && deploymentResult.codeId) // Upload-only success
				);

				if (isSuccessful) {
					console.log(
						`✅ ${contractConfig.contractName} deployed successfully`,
					);
					
					if (deploymentResult.address) {
						console.log(`   Address: ${deploymentResult.address}`);
					}
					
					if (deploymentResult.codeId) {
						console.log(`   Code ID: ${deploymentResult.codeId}`);
					}
					
					if (contractConfig.uploadOnly) {
						console.log(`   📤 Upload-only deployment completed`);
					}
					
					console.log();

					// Load the contract storage to create the contract object
					const contractStorage = await loadContractStorage(
						this.config.storageConfig,
						contractConfig.contractName,
					);

					results.set(contractConfig.contractName, {
						success: true,
						contract: contractStorage || undefined,
						dependencies: contractConfig.dependencies.map(
							(d) => d.contractName,
						),
					});
					successful++;
				} else {
					console.log(
						`❌ ${contractConfig.contractName} deployment failed: ${deploymentResult.error}\n`,
					);
					results.set(contractConfig.contractName, {
						success: false,
						error: deploymentResult.error,
						dependencies: contractConfig.dependencies.map(
							(d) => d.contractName,
						),
					});
					failed++;

					// Stop deployment on failure unless continuing
					break;
				}
			} catch (error) {
				const errorMsg = error instanceof Error ? error.message : String(error);
				console.log(
					`❌ ${contractConfig.contractName} deployment failed: ${errorMsg}\n`,
				);

				results.set(contractConfig.contractName, {
					success: false,
					error: errorMsg,
					dependencies: contractConfig.dependencies.map((d) => d.contractName),
				});
				failed++;

				// Break on first error (no continueOnError option in DeploymentOptions)
				break;
			}
		}

		const executionTime = Date.now() - startTime;

		console.log("🌊 Waterfall deployment completed!");
		console.log(`   Total contracts: ${deploymentOrder.length}`);
		console.log(`   Successful: ${successful}`);
		console.log(`   Failed: ${failed}`);
		console.log(`   Execution time: ${(executionTime / 1000).toFixed(2)}s`);

		return {
			totalContracts: deploymentOrder.length,
			successful,
			failed,
			results,
			deploymentOrder: deploymentOrder.map((c) => c.contractName),
			executionTime,
		};
	}

	/**
	 * Prepare deployment configuration for a specific contract
	 */
	private async prepareDeploymentConfig(
		contractConfig: WaterfallContractConfig,
	): Promise<ContractDeploymentConfig> {
		const wasmPath = path.join(
			this.config.artifactsDir,
			contractConfig.wasmFileName,
		);

		// Load and process init message with dependency substitution
		let initMsg: any = {};

		if (contractConfig.initConfigPath) {
			const initConfigFullPath = path.join(
				this.config.configsDir,
				contractConfig.initConfigPath,
			);

			try {
				const initConfigContent = await fs.readFile(initConfigFullPath, "utf8");
				initMsg = JSON.parse(initConfigContent);
			} catch (error) {
				console.log(
					`⚠️  Warning: Could not load init config for ${contractConfig.contractName}: ${error}`,
				);
			}
		}

		// Substitute dependency addresses
		initMsg = await this.substituteDependencyAddresses(
			initMsg,
			contractConfig.dependencies,
		);

		// Process with typed init message manager
		const typedInitMsgConfig: TypedInitMsgConfig = {
			contractName: contractConfig.contractName,
			skipValidation: false,
		};

		const processedInitMsg = await this.typedInitMsgManager.processInitMsg(
			initMsg,
			typedInitMsgConfig,
		);

		return {
			name: contractConfig.contractName,
			wasmFile: contractConfig.wasmFileName,
			wasmPath,
			initMsg: processedInitMsg.initMsg,
			label: contractConfig.label || contractConfig.contractName,
		};
	}

	/**
	 * Substitute dependency addresses in init message using unified placeholder resolver
	 */
	private async substituteDependencyAddresses(
		initMsg: any,
		dependencies: ContractDependency[],
	): Promise<any> {
		try {
			// Create placeholder context
			const context: PlaceholderContext = {
				walletInfo: this.walletInfo, // Use stored wallet info
				storageConfig: this.config.storageConfig
			};

			// Convert waterfall dependencies to placeholder format for backward compatibility
			const converted = this.convertToPlaceholderFormat(initMsg, dependencies);

			// Use unified placeholder resolver
			const resolver = createPlaceholderResolver(context);
			const result = await resolver.resolveAll(converted);

			if (result.errors.length > 0) {
				// Handle optional dependencies - check if errors are for optional deps
				const criticalErrors = result.errors.filter(error => {
					return !dependencies.some(dep => 
						dep.isOptional && error.includes(dep.contractName)
					);
				});

				if (criticalErrors.length > 0) {
					throw new Error(`Dependency resolution failed: ${criticalErrors.join(', ')}`);
				}

				// Log warnings for optional dependency failures
				result.errors.forEach(error => {
					console.log(`⚠️  Optional dependency not available: ${error}`);
				});
			}

			if (result.warnings.length > 0) {
				result.warnings.forEach(warning => {
					console.log(`⚠️  ${warning}`);
				});
			}

			return result.resolved;

		} catch (error) {
			console.error(`❌ Failed to substitute dependency addresses: ${error}`);
			throw error;
		}
	}

	/**
	 * Convert waterfall dependency format to unified placeholder format
	 * This maintains backward compatibility with existing waterfall configs
	 */
	private convertToPlaceholderFormat(initMsg: any, dependencies: ContractDependency[]): any {
		const converted = JSON.parse(JSON.stringify(initMsg)); // Deep clone

		for (const dependency of dependencies) {
			try {
				// Check if the target path already contains a valid placeholder
				const currentValue = this.getValueAtPath(converted, dependency.paramPath);
				
				// Skip conversion if the value is already a valid placeholder
				if (typeof currentValue === 'string' && this.isValidPlaceholder(currentValue)) {
					console.log(`   ✅ Skipping dependency conversion for ${dependency.contractName} - already has valid placeholder: ${currentValue}`);
					continue;
				}
				
				// Convert contract name to placeholder format
				const placeholder = `{${dependency.contractName}.wasm}`;
				
				// Set placeholder at the specified JSON path
				this.setValueAtPath(converted, dependency.paramPath, placeholder);
				console.log(`   🔧 Converting dependency ${dependency.contractName} to placeholder at ${dependency.paramPath}`);
				
			} catch (error) {
				console.log(`⚠️  Could not convert dependency ${dependency.contractName}: ${error}`);
			}
		}

		return converted;
	}

	/**
	 * Check if a string is a valid placeholder
	 */
	private isValidPlaceholder(value: string): boolean {
		const patterns = [
			/^\{.+\.wasm\}$/,                           // {contract_name.wasm}
			/^\{CODE_ID\..+\.wasm\}$/,                 // {CODE_ID.contract_name.wasm}
			/^\{CHECKSUM\..+\.wasm\}$/,                // {CHECKSUM.contract_name.wasm}
			/^\{DEPLOYER_ADDRESS\}$/,                  // {DEPLOYER_ADDRESS}
			/^\{ADMIN_ADDRESS\}$/                      // {ADMIN_ADDRESS}
		];

		return patterns.some(pattern => pattern.test(value));
	}

	/**
	 * Get value at JSON path (simple implementation for common patterns)
	 */
	private getValueAtPath(obj: any, path: string): any {
		const parts = path.split(".");
		let current = obj;

		for (const part of parts) {
			if (current && typeof current === 'object' && part in current) {
				current = current[part];
			} else {
				return undefined;
			}
		}

		return current;
	}

	/**
	 * Set value at JSON path (simple implementation for common patterns)
	 * @deprecated This method is kept for backward compatibility but will use unified resolver
	 */
	private setValueAtPath(obj: any, path: string, value: any): void {
		const parts = path.split(".");
		let current = obj;

		for (let i = 0; i < parts.length - 1; i++) {
			const part = parts[i];
			if (!(part in current)) {
				current[part] = {};
			}
			current = current[part];
		}

		current[parts[parts.length - 1]] = value;
	}

	/**
	 * Get deployment status summary
	 */
	async getDeploymentStatus(): Promise<{
		contracts: Array<{
			name: string;
			deployed: boolean;
			phase?: DeploymentPhase;
			address?: string;
			codeId?: number;
		}>;
	}> {
		const contracts = [];

		for (const contractConfig of this.config.contracts) {
			try {
				const storage = await loadContractStorage(
					this.config.storageConfig,
					contractConfig.contractName,
				);

				contracts.push({
					name: contractConfig.contractName,
					deployed: storage !== null,
					phase: storage?.phase,
					address: storage?.address,
					codeId: storage?.codeId,
				});
			} catch (error) {
				contracts.push({
					name: contractConfig.contractName,
					deployed: false,
				});
			}
		}

		return { contracts };
	}
}

// CLI handling
export async function handleWaterfallDeploy(args: string[]): Promise<void> {
	const configPath =
		args.find((arg) => arg.startsWith("--config="))?.split("=")[1] ||
		"waterfall-config.json";
	const force = args.includes("--force");
	const uploadOnly = args.includes("--upload-only");
	const network =
		args.find((arg) => arg.startsWith("--network="))?.split("=")[1] ||
		"thorchain";

	if (args.includes("--help") || args.includes("-h")) {
		console.log(`
Waterfall Deploy - Deploy contracts in dependency order

Usage: waterfall-deploy [options]

Options:
  --config=<path>        Waterfall deployment configuration file (default: waterfall-config.json)
  --network=<name>       Network name (default: thorchain)
  --force               Force redeploy existing contracts
  --upload-only         Only upload contracts, don't instantiate
  --continue-on-error   Continue deployment even if some contracts fail
  --status             Show deployment status instead of deploying
  -h, --help           Show this help message

Examples:
  waterfall-deploy --config=my-config.json
  waterfall-deploy --network=testnet
  waterfall-deploy --status
    `);
		return;
	}

	try {
		// Load waterfall configuration
		const configContent = await fs.readFile(configPath, "utf8");
		const config: WaterfallDeploymentConfig = JSON.parse(configContent);

		// Override storage config with CLI options
		config.storageConfig = {
			...config.storageConfig,
			network,
		};

		// Override deployment options with CLI options
		config.deploymentOptions = {
			...config.deploymentOptions,
			forceRedeploy: force,
			uploadOnly: uploadOnly,
			storageConfig: config.storageConfig, // Ensure storageConfig is preserved
		};

		// Initialize wallet and client
		const { DEPLOYMENT_CONFIG, mnemonic } = await import("./config.js");
		const walletUtils = await import("./utils/wallet.js");

		const networkConfig = {
			chainId: DEPLOYMENT_CONFIG.network,
			rpc: DEPLOYMENT_CONFIG.rpc,
			explorer: DEPLOYMENT_CONFIG.chainExplorer,
		};

		const walletInfo = await walletUtils.createWalletAndClient(
			networkConfig,
			DEPLOYMENT_CONFIG.gasPrice,
			mnemonic,
		);

		const manager = new WaterfallDeploymentManager(walletInfo, config);

		if (args.includes("--status")) {
			// Show deployment status
			const status = await manager.getDeploymentStatus();

			console.log("\n📋 Deployment Status:\n");
			console.log(
				"Contract Name                Phase       Address                                     Code ID",
			);
			console.log("─".repeat(88));

			for (const contract of status.contracts) {
				const phase = contract.phase || "NOT_DEPLOYED";
				const address = contract.address || "-";
				const codeId = contract.codeId ? contract.codeId.toString() : "-";

				console.log(
					`${contract.name.padEnd(28)} ${phase.padEnd(11)} ${address.padEnd(43)} ${codeId}`,
				);
			}
			console.log();
		} else {
			// Execute deployment
			const result = await manager.deployAll();

			if (result.failed > 0) {
				process.exit(1);
			}
		}
	} catch (error) {
		console.error("❌ Waterfall deployment failed:", error);
		process.exit(1);
	}
}
