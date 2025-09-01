import * as fs from 'fs';
import * as path from 'path';
import { CONFIGS_PATH, DEPLOYMENTS_PATH } from "./config.js";

// Schema generation configuration
export interface SchemaConfig {
  artifactsDir?: string;
  schemasDir?: string;
  outputDir?: string;
  contractNames?: string[];
  generateAll?: boolean;
  force?: boolean;
  dryRun?: boolean;
}

// Schema generation result
export interface SchemaResult {
  success: boolean;
  generatedSchemas: string[];
  errors: string[];
  warnings: string[];
  dryRunActions?: string[];
}

// Single contract schema result
export interface ContractSchemaResult {
  contractName: string;
  success: boolean;
  schemaPath?: string;
  actions: string[];
  errors: string[];
  warnings: string[];
}

/**
 * Main class for generating JSON schemas from contract artifacts
 */
export class SchemaGenerator {
  private artifactsDir: string;
  private schemasDir: string;
  private outputDir: string;

  constructor(config: {
    artifactsDir?: string;
    schemasDir?: string;
    outputDir?: string;
  } = {}) {
    this.artifactsDir = config.artifactsDir || 'artifacts';
    this.schemasDir = config.schemasDir || 'contracts';
    this.outputDir = config.outputDir || path.join(process.cwd(), 'schemas');
  }

  /**
   * Generate schemas based on configuration
   */
  async generateSchemas(config: SchemaConfig): Promise<SchemaResult> {
    const result: SchemaResult = {
      success: true,
      generatedSchemas: [],
      errors: [],
      warnings: [],
      dryRunActions: config.dryRun ? [] : undefined
    };

    try {
      let contractsToGenerate: string[] = [];

      if (config.generateAll) {
        // Find all contracts with schemas
        contractsToGenerate = await this.findAllContractsWithSchemas();
      } else if (config.contractNames && config.contractNames.length > 0) {
        contractsToGenerate = config.contractNames;
      } else {
        result.errors.push('No contracts specified for schema generation. Use --all or specify contract names.');
        result.success = false;
        return result;
      }

      if (contractsToGenerate.length === 0) {
        result.warnings.push('No contracts found for schema generation.');
        return result;
      }

      // Generate schema for each contract
      for (const contractName of contractsToGenerate) {
        const contractResult = await this.generateSingleSchema(contractName, config);
        
        if (contractResult.success) {
          result.generatedSchemas.push(contractName);
          if (config.dryRun) {
            result.dryRunActions!.push(...contractResult.actions);
          }
        } else {
          result.success = false;
          result.errors.push(...contractResult.errors);
        }

        result.warnings.push(...contractResult.warnings);
      }

      // Create output directory if not in dry run mode
      if (!config.dryRun && result.success && result.generatedSchemas.length > 0) {
        await this.ensureOutputDirectory();
      }

    } catch (error) {
      result.success = false;
      result.errors.push(`Schema generation failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Generate schema for a single contract
   */
  async generateSingleSchema(contractName: string, config: SchemaConfig): Promise<ContractSchemaResult> {
    const result: ContractSchemaResult = {
      contractName,
      success: true,
      actions: [],
      errors: [],
      warnings: []
    };

    try {
      // Find schema file paths
      const schemaPaths = this.findContractSchemaFiles(contractName);
      
      if (schemaPaths.length === 0) {
        result.warnings.push(`No schema files found for contract '${contractName}'`);
        return result;
      }

      // Look for instantiate schema specifically
      const instantiateSchemaPath = schemaPaths.find(p => 
        p.includes('instantiate') || p.includes('InstantiateMsg') || p.includes('execute_msg')
      ) || schemaPaths[0];

      if (!fs.existsSync(instantiateSchemaPath)) {
        result.errors.push(`Schema file not found: ${instantiateSchemaPath}`);
        result.success = false;
        return result;
      }

      // Read the schema file
      const schemaContent = fs.readFileSync(instantiateSchemaPath, 'utf-8');
      let schemaData: any;

      try {
        schemaData = JSON.parse(schemaContent);
      } catch (error) {
        result.errors.push(`Invalid JSON in schema file ${instantiateSchemaPath}: ${error}`);
        result.success = false;
        return result;
      }

      // Extract instantiate message schema
      const instantiateSchema = this.extractInstantiateSchema(schemaData);
      
      if (!instantiateSchema) {
        result.errors.push(`Could not find instantiate message schema in ${instantiateSchemaPath}`);
        result.success = false;
        return result;
      }

      // Generate output file path
      const outputFileName = `${contractName.replace(/-/g, '_')}_instantiate_schema.json`;
      const outputPath = path.join(this.outputDir, outputFileName);

      result.actions.push(`Generate schema: ${outputPath}`);
      result.schemaPath = outputPath;

      if (!config.dryRun) {
        // Ensure output directory exists
        await this.ensureOutputDirectory();

        // Write processed schema
        const processedSchema = this.processSchemaForInitMsg(instantiateSchema, contractName);
        fs.writeFileSync(outputPath, JSON.stringify(processedSchema, null, 2), 'utf-8');
        
        result.actions.push(`Generated instantiate schema for ${contractName}`);
      }

    } catch (error) {
      result.success = false;
      result.errors.push(`Failed to generate schema for '${contractName}': ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Find all contracts with schema files
   */
  private async findAllContractsWithSchemas(): Promise<string[]> {
    const contracts: string[] = [];

    if (!fs.existsSync(this.schemasDir)) {
      return contracts;
    }

    try {
      // Look for schema directories in contracts folder
      const entries = fs.readdirSync(this.schemasDir, { withFileTypes: true });
      
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name.startsWith('rujira-')) {
          const contractSchemaDir = path.join(this.schemasDir, entry.name, 'schema');
          
          if (fs.existsSync(contractSchemaDir)) {
            // Check if there are JSON schema files
            const schemaFiles = fs.readdirSync(contractSchemaDir).filter(f => f.endsWith('.json'));
            
            if (schemaFiles.length > 0) {
              contracts.push(entry.name);
            }
          }
        }
      }

      return contracts;
    } catch (error) {
      console.warn(`Warning: Could not scan contracts directory ${this.schemasDir}:`, error);
      return contracts;
    }
  }

  /**
   * Find schema files for a specific contract
   */
  private findContractSchemaFiles(contractName: string): string[] {
    const schemaPaths: string[] = [];
    
    // Primary location: contracts/CONTRACT_NAME/schema/
    const primarySchemaDir = path.join(this.schemasDir, contractName, 'schema');
    
    if (fs.existsSync(primarySchemaDir)) {
      const schemaFiles = fs.readdirSync(primarySchemaDir)
        .filter(f => f.endsWith('.json'))
        .map(f => path.join(primarySchemaDir, f));
      
      schemaPaths.push(...schemaFiles);
    }

    // Alternative location: contracts/CONTRACT_NAME/schema/raw/
    const rawSchemaDir = path.join(this.schemasDir, contractName, 'schema', 'raw');
    
    if (fs.existsSync(rawSchemaDir)) {
      const rawSchemaFiles = fs.readdirSync(rawSchemaDir)
        .filter(f => f.endsWith('.json'))
        .map(f => path.join(rawSchemaDir, f));
      
      schemaPaths.push(...rawSchemaFiles);
    }

    return schemaPaths;
  }

  /**
   * Extract instantiate message schema from CosmWasm schema
   */
  private extractInstantiateSchema(schemaData: any): any {
    // Try different common locations for instantiate message
    const possiblePaths = [
      ['instantiate'],
      ['execute', 'oneOf', 0], // Sometimes instantiate is first in execute
      ['definitions', 'InstantiateMsg'],
      ['definitions', 'ExecuteMsg', 'anyOf', 0],
      ['definitions', 'ExecuteMsg', 'oneOf', 0],
      ['$defs', 'InstantiateMsg'],
      ['$defs', 'ExecuteMsg']
    ];

    for (const pathArray of possiblePaths) {
      let current = schemaData;
      let found = true;

      for (const key of pathArray) {
        if (current && typeof current === 'object' && key in current) {
          current = current[key];
        } else {
          found = false;
          break;
        }
      }

      if (found && current && typeof current === 'object') {
        return current;
      }
    }

    // Fallback: If schema is directly an object with properties, use it
    if (schemaData && schemaData.type === 'object' && schemaData.properties) {
      return schemaData;
    }

    return null;
  }

  /**
   * Process schema to be suitable for init message validation
   */
  private processSchemaForInitMsg(schema: any, contractName: string): any {
    const processedSchema = {
      $schema: "http://json-schema.org/draft-07/schema#",
      title: `${contractName} Instantiate Message`,
      description: `JSON Schema for ${contractName} instantiate message parameters`,
      type: "object",
      ...schema
    };

    // Add metadata
    processedSchema._metadata = {
      contractName,
      generatedAt: new Date().toISOString(),
      schemaVersion: "1.0",
      purpose: "init_msg_validation"
    };

    // Ensure properties exist
    if (!processedSchema.properties) {
      processedSchema.properties = {};
    }

    return processedSchema;
  }

  /**
   * Ensure output directory exists
   */
  private async ensureOutputDirectory(): Promise<void> {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /**
   * Get schema generation status
   */
  async getSchemaStatus(contractNames?: string[]): Promise<{
    availableContracts: string[];
    contractStatuses: Record<string, {
      hasSchemaFiles: boolean;
      schemaFiles: string[];
      hasGeneratedSchema: boolean;
      generatedSchemaPath?: string;
    }>;
  }> {
    const availableContracts = await this.findAllContractsWithSchemas();
    const contractsToCheck = contractNames || availableContracts;
    const contractStatuses: Record<string, any> = {};

    for (const contractName of contractsToCheck) {
      const schemaFiles = this.findContractSchemaFiles(contractName);
      const generatedSchemaPath = path.join(this.outputDir, `${contractName.replace(/-/g, '_')}_instantiate_schema.json`);
      const hasGeneratedSchema = fs.existsSync(generatedSchemaPath);

      contractStatuses[contractName] = {
        hasSchemaFiles: schemaFiles.length > 0,
        schemaFiles,
        hasGeneratedSchema,
        generatedSchemaPath: hasGeneratedSchema ? generatedSchemaPath : undefined
      };
    }

    return {
      availableContracts,
      contractStatuses
    };
  }
}

/**
 * Convenience function to generate schemas
 */
export async function generateSchemas(config: SchemaConfig): Promise<SchemaResult> {
  const generator = new SchemaGenerator();
  return generator.generateSchemas(config);
}

/**
 * Convenience function to get schema status
 */
export async function getSchemaStatus(contractNames?: string[]): Promise<{
  availableContracts: string[];
  contractStatuses: Record<string, {
    hasSchemaFiles: boolean;
    schemaFiles: string[];
    hasGeneratedSchema: boolean;
    generatedSchemaPath?: string;
  }>;
}> {
  const generator = new SchemaGenerator();
  return generator.getSchemaStatus(contractNames);
}

/**
 * CLI handler for generate-schema command
 */
export async function handleGenerateSchema(args: string[]): Promise<void> {
  const config: SchemaConfig = {
    contractNames: [],
    generateAll: false,
    force: false,
    dryRun: false
  };

  // Parse command line arguments
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    switch (arg) {
      case '--all':
        config.generateAll = true;
        break;
      case '--dry-run':
        config.dryRun = true;
        break;
      case '--force':
        config.force = true;
        break;
      case '--artifacts-dir':
        config.artifactsDir = args[++i];
        break;
      case '--schemas-dir':
        config.schemasDir = args[++i];
        break;
      case '--output-dir':
        config.outputDir = args[++i];
        break;
      case '--status':
        // Show status instead of generating
        const status = await getSchemaStatus();
        console.log('\n📊 Schema Generation Status:');
        console.log(`\nAvailable contracts (${status.availableContracts.length}):`);
        
        if (status.availableContracts.length === 0) {
          console.log('  None found');
        } else {
          for (const contractName of status.availableContracts) {
            const contractStatus = status.contractStatuses[contractName];
            console.log(`\n  ${contractName}:`);
            console.log(`    Schema Files: ${contractStatus.hasSchemaFiles ? '✅ (' + contractStatus.schemaFiles.length + ')' : '❌'}`);
            console.log(`    Generated Schema: ${contractStatus.hasGeneratedSchema ? '✅' : '❌'}`);
            
            if (contractStatus.schemaFiles.length > 0) {
              console.log(`      Files: ${contractStatus.schemaFiles.map(f => path.basename(f)).join(', ')}`);
            }
            
            if (contractStatus.generatedSchemaPath) {
              console.log(`      Generated: ${contractStatus.generatedSchemaPath}`);
            }
          }
        }
        return;
      default:
        if (!arg.startsWith('--')) {
          config.contractNames!.push(arg);
        }
        break;
    }
  }

  // Execute schema generation
  console.log(`\n📋 ${config.dryRun ? 'DRY RUN: ' : ''}Generating schemas...`);
  
  const generator = new SchemaGenerator({
    artifactsDir: config.artifactsDir,
    schemasDir: config.schemasDir,
    outputDir: config.outputDir
  });
  
  const result = await generator.generateSchemas(config);

  // Display results
  if (config.dryRun && result.dryRunActions) {
    console.log('\n📋 Actions that would be performed:');
    for (const action of result.dryRunActions) {
      console.log(`  - ${action}`);
    }
  }

  if (result.success) {
    console.log(`\n✅ Successfully generated ${result.generatedSchemas.length} schema(s)`);
    if (result.generatedSchemas.length > 0) {
      console.log(`   Generated: ${result.generatedSchemas.join(', ')}`);
    }
  } else {
    console.log('\n❌ Schema generation failed');
  }

  // Show warnings
  if (result.warnings.length > 0) {
    console.log('\n⚠️  Warnings:');
    for (const warning of result.warnings) {
      console.log(`  - ${warning}`);
    }
  }

  // Show errors
  if (result.errors.length > 0) {
    console.log('\n💥 Errors:');
    for (const error of result.errors) {
      console.log(`  - ${error}`);
    }
  }

  // Show usage if no contracts specified
  if (!config.generateAll && (!config.contractNames || config.contractNames.length === 0)) {
    console.log('\nUsage: generate-schema [contract-name...] [options]');
    console.log('Options:');
    console.log('  --all              Generate schemas for all contracts');
    console.log('  --dry-run          Show what would be generated without doing it');
    console.log('  --force            Overwrite existing schemas');
    console.log('  --artifacts-dir    Directory containing contract artifacts');
    console.log('  --schemas-dir      Directory containing contract schemas');
    console.log('  --output-dir       Directory to output generated schemas');
    console.log('  --status           Show current schema status');
  }
}
