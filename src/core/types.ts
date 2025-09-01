/**
 * Unified Type Definitions for CosmWasm Deployment Framework
 * 
 * This file consolidates all type definitions used across different deployment systems
 * to eliminate duplication and ensure consistency.
 */

import type { UploadResult, InstantiateResult } from "@cosmjs/cosmwasm-stargate";
import type { SigningCosmWasmClient } from "@cosmjs/cosmwasm-stargate";
import type { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";

// ============================================================================
// CORE WALLET AND CLIENT TYPES
// ============================================================================

/**
 * Unified wallet information interface
 */
export interface WalletInfo {
  client: SigningCosmWasmClient;
  wallet: DirectSecp256k1HdWallet;
  address: string;
}

/**
 * Network configuration
 */
export interface NetworkConfig {
  chainId: string;
  rpc: string;
  explorer?: string;
  gasPrice?: string;
}

// ============================================================================
// DEPLOYMENT PHASES AND STORAGE
// ============================================================================

/**
 * Contract deployment phases
 */
export enum DeploymentPhase {
  UPLOADED = "UPLOADED",
  INSTANTIATED = "INSTANTIATED"
}

/**
 * Storage configuration for contract data
 */
export interface StorageConfig {
  network: string;
  baseDir?: string;
}

/**
 * Individual contract storage structure
 */
export interface ContractStorage {
  contractName: string;
  wasmFile: string;
  phase: DeploymentPhase;
  codeId?: number;
  address?: string;
  uploadTxHash?: string;
  instantiateTxHash?: string;
  uploadedAt?: string;
  instantiatedAt?: string;
  metadata?: {
    label?: string;
    admin?: string;
    initMsg?: any;
  };
}

// ============================================================================
// CONTRACT CONFIGURATION TYPES
// ============================================================================

/**
 * Basic contract deployment configuration
 */
export interface ContractConfig {
  name: string;
  wasmFile: string;
  wasmPath?: string;
  label?: string;
  admin?: string;
  initMsg: any;
  gasLimit?: number;
}

/**
 * Contract dependency specification
 */
export interface ContractDependency {
  contractName: string;
  paramPath: string;
  isOptional?: boolean;
}

/**
 * Simple contract configuration with string dependencies
 */
export interface SimpleContractConfig extends ContractConfig {
  dependencies?: string[];
}

/**
 * Extended contract configuration for waterfall deployments
 */
export interface WaterfallContractConfig extends ContractConfig {
  priority: number;
  dependencies: ContractDependency[];
  initConfigPath?: string;
}

// ============================================================================
// DEPLOYMENT OPTIONS AND RESULTS
// ============================================================================

/**
 * Unified deployment options
 */
export interface DeploymentOptions {
  storageConfig: StorageConfig;
  skipExisting?: boolean;
  forceRedeploy?: boolean;
  uploadOnly?: boolean;
  instantiateOnly?: boolean;
  dryRun?: boolean;
  continueOnError?: boolean;
  gasPrice?: string;
  gasLimit?: number;
}

/**
 * Single contract deployment result
 */
export interface ContractDeploymentResult {
  name: string;
  wasmFile: string;
  phase: DeploymentPhase;
  codeId?: number;
  address?: string;
  uploadTxHash?: string;
  instantiateTxHash?: string;
  error?: string;
  skipped?: boolean;
  executionTime?: number;
}

/**
 * Batch deployment result summary
 */
export interface DeploymentSummary {
  total: number;
  uploaded: number;
  instantiated: number;
  skipped: number;
  failed: number;
}

/**
 * Complete batch deployment result
 */
export interface BatchDeploymentResult {
  success: boolean;
  results: ContractDeploymentResult[];
  summary: DeploymentSummary;
  executionTime: number;
}

// ============================================================================
// WATERFALL DEPLOYMENT SPECIFIC TYPES
// ============================================================================

/**
 * Dependency resolution result
 */
export interface DependencyResolutionResult {
  deploymentOrder: WaterfallContractConfig[];
  dependencyMap: Map<string, ContractDependency[]>;
  circularDependencies: string[][];
}

/**
 * Waterfall deployment configuration
 */
export interface WaterfallDeploymentConfig {
  contracts: WaterfallContractConfig[];
  artifactsDir: string;
  configsDir: string;
  schemasDir: string;
  storageConfig: StorageConfig;
  deploymentOptions?: DeploymentOptions;
}

/**
 * Enhanced waterfall deployment result
 */
export interface WaterfallDeploymentResult {
  totalContracts: number;
  successful: number;
  failed: number;
  results: Map<string, {
    success: boolean;
    contract?: ContractStorage;
    error?: string;
    dependencies?: string[];
  }>;
  deploymentOrder: string[];
  executionTime: number;
}

// ============================================================================
// STRATEGY DEPLOYMENT TYPES
// ============================================================================

/**
 * Deployment strategy type
 */
export enum DeploymentStrategy {
  SIMPLE = "simple",
  WATERFALL = "waterfall",
  PARALLEL = "parallel",
  CUSTOM = "custom"
}

/**
 * Strategy deployment configuration
 */
export interface StrategyDeploymentConfig {
  strategy: DeploymentStrategy;
  contracts: ContractConfig[];
  strategyOptions?: {
    [key: string]: any;
  };
  storageConfig: StorageConfig;
  deploymentOptions?: DeploymentOptions;
}

// ============================================================================
// UPLOAD AND INSTANTIATE OPERATION TYPES
// ============================================================================

/**
 * Upload operation configuration
 */
export interface UploadConfig {
  wasmBytes: Uint8Array;
  uploader: string;
  gasPrice: number | "auto";
}

/**
 * Upload operation result
 */
export interface UploadOperationResult {
  success: boolean;
  codeId?: number;
  transactionHash?: string;
  gasUsed?: number;
  error?: string;
}

/**
 * Instantiate operation configuration
 */
export interface InstantiateConfig {
  codeId: number;
  initMsg: any;
  label: string;
  admin?: string;
  funds?: { denom: string; amount: string }[];
  gasPrice: number | "auto";
}

/**
 * Instantiate operation result
 */
export interface InstantiateOperationResult {
  success: boolean;
  contractAddress?: string;
  transactionHash?: string;
  gasUsed?: number;
  error?: string;
}

// ============================================================================
// VALIDATION AND ERROR TYPES
// ============================================================================

/**
 * Configuration validation result
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings?: string[];
}

/**
 * Batch validation result
 */
export interface BatchValidationResult {
  valid: boolean;
  errors: { [contractName: string]: string[] };
  warnings?: { [contractName: string]: string[] };
}

/**
 * Deployment error with context
 */
export interface DeploymentError extends Error {
  contractName?: string;
  phase?: DeploymentPhase;
  operation?: string;
  transactionHash?: string;
  context?: any;
}

// ============================================================================
// TYPED INIT MESSAGE TYPES
// ============================================================================

/**
 * Typed init message configuration
 */
export interface TypedInitMsgConfig {
  contractName: string;
  skipValidation?: boolean;
  customValidation?: (initMsg: any) => ValidationResult;
}

/**
 * Typed init message processing result
 */
export interface TypedInitMsgResult {
  initMsg: any;
  validation: ValidationResult;
  processedFields?: string[];
}

// ============================================================================
// UTILITY TYPES
// ============================================================================

/**
 * Generic success/error result wrapper
 */
export type Result<T> = 
  | { success: true; data: T }
  | { success: false; error: string };

/**
 * Async operation status
 */
export enum OperationStatus {
  PENDING = "pending",
  IN_PROGRESS = "in_progress",
  COMPLETED = "completed",
  FAILED = "failed",
  CANCELLED = "cancelled"
}

/**
 * Progress tracking for long operations
 */
export interface OperationProgress {
  status: OperationStatus;
  current: number;
  total: number;
  message?: string;
  startTime: number;
  endTime?: number;
}
