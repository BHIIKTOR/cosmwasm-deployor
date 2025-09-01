import * as fs from 'fs';
import * as path from 'path';
import { loadContractStorage, DeploymentPhase, StorageConfig } from './individual-storage.js';
import { CONFIGS_PATH, DEPLOYMENTS_PATH } from "./config.js";

// CosmWasm types that need special handling
export type CosmWasmTypes = 'HexBinary' | 'Uint128' | 'Decimal' | 'Binary';

// Configuration for typed initMsg validation
export interface TypedInitMsgConfig {
  contractName: string;
  schemaPath?: string;
  templateValues?: Record<string, any>;
  skipValidation?: boolean;
}

// Result of initMsg processing
export interface ProcessedInitMsg {
  initMsg: any;
  warnings: string[];
  errors: string[];
}

// Schema validation result
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

// Template substitution result
export interface TemplateResult {
  value: any;
  substitutions: Record<string, string>;
  errors: string[];
}

/**
 * Main class for handling typed initMsg parameters with schema validation
 */
export class TypedInitMsgManager {
  private schemaCache: Map<string, any> = new Map();
  private contractStorageCache: Map<string, any> = new Map();

  /**
   * Process initMsg with type validation and template substitution
   */
  async processInitMsg(
    initMsg: any,
    config: TypedInitMsgConfig
  ): Promise<ProcessedInitMsg> {
    const result: ProcessedInitMsg = {
      initMsg: JSON.parse(JSON.stringify(initMsg)), // Deep clone
      warnings: [],
      errors: []
    };

    try {
      // Step 1: Load schema if validation is enabled
      let schema: any = null;
      if (!config.skipValidation) {
        const schemaResult = await this.loadSchema(config.contractName, config.schemaPath);
        if (schemaResult.errors.length > 0) {
          result.errors.push(...schemaResult.errors);
          return result;
        }
        schema = schemaResult.schema;
      }

      // Step 2: Perform template substitution
      const templateResult = await this.substituteTemplates(
        result.initMsg,
        config.templateValues || {}
      );
      
      if (templateResult.errors.length > 0) {
        result.errors.push(...templateResult.errors);
        return result;
      }

      result.initMsg = templateResult.value;
      
      if (Object.keys(templateResult.substitutions).length > 0) {
        result.warnings.push(
          `Template substitutions performed: ${JSON.stringify(templateResult.substitutions, null, 2)}`
        );
      }

      // Step 3: Validate against schema
      if (!config.skipValidation && schema) {
        const validationResult = await this.validateAgainstSchema(result.initMsg, schema);
        result.errors.push(...validationResult.errors);
        result.warnings.push(...validationResult.warnings);
      }

      // Step 4: Convert CosmWasm types
      const conversionResult = this.convertCosmWasmTypes(result.initMsg, schema);
      result.initMsg = conversionResult.value;
      result.warnings.push(...conversionResult.warnings);

    } catch (error) {
      result.errors.push(`Failed to process initMsg: ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Load CosmWasm schema from file system
   */
  private async loadSchema(contractName: string, schemaPath?: string): Promise<{
    schema: any | null;
    errors: string[];
  }> {
    const errors: string[] = [];
    
    // Check cache first
    const cacheKey = schemaPath || contractName;
    if (this.schemaCache.has(cacheKey)) {
      return { schema: this.schemaCache.get(cacheKey), errors: [] };
    }

    try {
      let finalSchemaPath: string;

      if (schemaPath) {
        finalSchemaPath = schemaPath;
      } else {
        // Auto-discover schema path
        const possiblePaths = [
          path.join('contracts', contractName, 'schema', `${contractName}.json`),
          path.join('contracts', contractName.replace(/_/g, '-'), 'schema', `${contractName.replace(/_/g, '-')}.json`),
          path.join('contracts', `rujira-${contractName}`, 'schema', `rujira-${contractName}.json`),
          path.join('contracts', `rujira-${contractName.replace(/_/g, '-')}`, 'schema', `rujira-${contractName.replace(/_/g, '-')}.json`)
        ];

        let schemaFound = false;
        for (const possiblePath of possiblePaths) {
          if (fs.existsSync(possiblePath)) {
            finalSchemaPath = possiblePath;
            schemaFound = true;
            break;
          }
        }

        if (!schemaFound) {
          errors.push(`Could not find schema for contract '${contractName}'. Searched paths: ${possiblePaths.join(', ')}`);
          return { schema: null, errors };
        }
      }

      const schemaContent = fs.readFileSync(finalSchemaPath!, 'utf-8');
      const schema = JSON.parse(schemaContent);

      // Cache the schema
      this.schemaCache.set(cacheKey, schema);

      return { schema, errors: [] };
    } catch (error) {
      errors.push(`Failed to load schema: ${error instanceof Error ? error.message : String(error)}`);
      return { schema: null, errors };
    }
  }

  /**
   * Substitute {CONTRACT_FILE_NAME.WASM} templates with actual addresses
   */
  private async substituteTemplates(
    value: any,
    templateValues: Record<string, any>
  ): Promise<TemplateResult> {
    const result: TemplateResult = {
      value: JSON.parse(JSON.stringify(value)), // Deep clone
      substitutions: {},
      errors: []
    };

    try {
      await this.performSubstitution(result.value, templateValues, result);
    } catch (error) {
      result.errors.push(`Template substitution failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Recursively substitute templates in any object structure
   */
  private async performSubstitution(
    obj: any,
    templateValues: Record<string, any>,
    result: TemplateResult
  ): Promise<void> {
    if (typeof obj === 'string') {
      // Check for template patterns
      const templatePattern = /\{([A-Z_]+)\.WASM\}/g;
      const matches = [...obj.matchAll(templatePattern)];

      for (const match of matches) {
        const contractFileName = match[1];
        const templateKey = match[0];

        // Try to resolve from provided template values first
        if (templateValues[templateKey]) {
          result.substitutions[templateKey] = templateValues[templateKey];
          continue;
        }

        // Auto-resolve from storage
        try {
          const contractName = this.convertFileNameToContractName(contractFileName);
          const contractData = await this.loadContractAddress(contractName);
          
          if (contractData) {
            result.substitutions[templateKey] = contractData.contractAddress;
          } else {
            result.errors.push(`Could not resolve template '${templateKey}' - contract not found or not deployed`);
          }
        } catch (error) {
          result.errors.push(`Failed to resolve template '${templateKey}': ${error instanceof Error ? error.message : String(error)}`);
        }
      }

    } else if (Array.isArray(obj)) {
      for (const item of obj) {
        await this.performSubstitution(item, templateValues, result);
      }
    } else if (obj && typeof obj === 'object') {
      for (const key in obj) {
        await this.performSubstitution(obj[key], templateValues, result);
      }
    }

    // Apply substitutions
    if (typeof obj === 'string' && Object.keys(result.substitutions).length > 0) {
      let substituted = obj;
      for (const [template, value] of Object.entries(result.substitutions)) {
        substituted = substituted.replace(new RegExp(template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), value);
      }
      return substituted as any;
    }
  }

  /**
   * Convert file name to contract name (e.g., "RUJIRA_GHOST_REGISTRY" -> "rujira-ghost-registry")
   */
  private convertFileNameToContractName(fileName: string): string {
    return fileName.toLowerCase().replace(/_/g, '-');
  }

  /**
   * Load contract address from storage
   */
  private async loadContractAddress(contractName: string): Promise<{ contractAddress: string } | null> {
    // Check cache first
    if (this.contractStorageCache.has(contractName)) {
      return this.contractStorageCache.get(contractName);
    }

    try {
      // Create default storage config for loading existing contracts
      const defaultStorageConfig: StorageConfig = {
        baseDir: DEPLOYMENTS_PATH,
        network: 'thorchain',
        isDryRun: false
      };

      const storage = await loadContractStorage(defaultStorageConfig, contractName);
      if (storage && storage.phase === DeploymentPhase.INSTANTIATED && storage.address) {
        const result = { contractAddress: storage.address };
        this.contractStorageCache.set(contractName, result);
        return result;
      }
    } catch (error) {
      // Contract not found or not deployed
    }

    return null;
  }

  /**
   * Validate initMsg against CosmWasm JSON schema
   */
  private async validateAgainstSchema(
    initMsg: any,
    schema: any
  ): Promise<ValidationResult> {
    const result: ValidationResult = {
      isValid: true,
      errors: [],
      warnings: []
    };

    try {
      // Get the instantiate schema
      const instantiateSchema = schema.instantiate;
      if (!instantiateSchema) {
        result.errors.push('Schema does not contain instantiate message definition');
        result.isValid = false;
        return result;
      }

      // Validate against the schema
      const validation = this.validateObjectAgainstSchema(initMsg, instantiateSchema);
      result.errors.push(...validation.errors);
      result.warnings.push(...validation.warnings);
      result.isValid = validation.isValid;

    } catch (error) {
      result.errors.push(`Schema validation failed: ${error instanceof Error ? error.message : String(error)}`);
      result.isValid = false;
    }

    return result;
  }

  /**
   * Validate an object against a JSON schema (simplified implementation)
   */
  private validateObjectAgainstSchema(
    obj: any,
    schema: any,
    path: string = ''
  ): ValidationResult {
    const result: ValidationResult = {
      isValid: true,
      errors: [],
      warnings: []
    };

    // Check required fields
    if (schema.required && Array.isArray(schema.required)) {
      for (const requiredField of schema.required) {
        if (!(requiredField in obj)) {
          result.errors.push(`Missing required field '${requiredField}' at ${path || 'root'}`);
          result.isValid = false;
        }
      }
    }

    // Check object properties
    if (schema.properties && typeof obj === 'object' && obj !== null) {
      for (const [key, value] of Object.entries(obj)) {
        const propertySchema = schema.properties[key];
        if (!propertySchema) {
          if (schema.additionalProperties === false) {
            result.warnings.push(`Unexpected property '${key}' at ${path}`);
          }
          continue;
        }

        // Recursively validate property
        const propertyPath = path ? `${path}.${key}` : key;
        const propertyValidation = this.validateFieldAgainstSchema(value, propertySchema, propertyPath, schema);
        result.errors.push(...propertyValidation.errors);
        result.warnings.push(...propertyValidation.warnings);
        if (!propertyValidation.isValid) {
          result.isValid = false;
        }
      }
    }

    return result;
  }

  /**
   * Validate a single field against its schema
   */
  private validateFieldAgainstSchema(
    value: any,
    fieldSchema: any,
    path: string,
    rootSchema: any
  ): ValidationResult {
    const result: ValidationResult = {
      isValid: true,
      errors: [],
      warnings: []
    };

    // Handle $ref (type references)
    if (fieldSchema.$ref) {
      const refPath = fieldSchema.$ref.replace('#/definitions/', '');
      const referencedSchema = rootSchema.definitions?.[refPath];
      if (referencedSchema) {
        return this.validateFieldAgainstSchema(value, referencedSchema, path, rootSchema);
      } else {
        result.errors.push(`Could not resolve reference '${fieldSchema.$ref}' at ${path}`);
        result.isValid = false;
        return result;
      }
    }

    // Handle allOf (schema composition)
    if (fieldSchema.allOf && Array.isArray(fieldSchema.allOf)) {
      for (const subSchema of fieldSchema.allOf) {
        const subValidation = this.validateFieldAgainstSchema(value, subSchema, path, rootSchema);
        result.errors.push(...subValidation.errors);
        result.warnings.push(...subValidation.warnings);
        if (!subValidation.isValid) {
          result.isValid = false;
        }
      }
      return result;
    }

    // Type validation
    if (fieldSchema.type) {
      const expectedType = fieldSchema.type;
      const actualType = this.getJsonType(value);

      if (expectedType !== actualType) {
        result.errors.push(`Type mismatch at ${path}: expected ${expectedType}, got ${actualType}`);
        result.isValid = false;
      }

      // Additional format validation for integers
      if (expectedType === 'integer' && fieldSchema.format) {
        const formatValidation = this.validateIntegerFormat(value, fieldSchema.format, path);
        result.errors.push(...formatValidation.errors);
        result.warnings.push(...formatValidation.warnings);
        if (!formatValidation.isValid) {
          result.isValid = false;
        }
      }
    }

    return result;
  }

  /**
   * Get JSON type of a value
   */
  private getJsonType(value: any): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (typeof value === 'object') return 'object';
    if (typeof value === 'number') {
      return Number.isInteger(value) ? 'integer' : 'number';
    }
    return typeof value;
  }

  /**
   * Validate integer format (uint64, etc.)
   */
  private validateIntegerFormat(
    value: any,
    format: string,
    path: string
  ): ValidationResult {
    const result: ValidationResult = {
      isValid: true,
      errors: [],
      warnings: []
    };

    if (format === 'uint64') {
      if (value < 0) {
        result.errors.push(`Value at ${path} must be non-negative for uint64 format`);
        result.isValid = false;
      }
      if (value > Number.MAX_SAFE_INTEGER) {
        result.warnings.push(`Value at ${path} exceeds JavaScript safe integer range for uint64`);
      }
    }

    return result;
  }

  /**
   * Convert CosmWasm types to proper format
   */
  private convertCosmWasmTypes(
    obj: any,
    schema: any
  ): { value: any; warnings: string[] } {
    const warnings: string[] = [];
    const converted = this.performTypeConversion(obj, schema, warnings);
    return { value: converted, warnings };
  }

  /**
   * Perform CosmWasm type conversion
   */
  private performTypeConversion(obj: any, schema: any, warnings: string[]): any {
    if (!schema) return obj;

    // For now, CosmWasm types like Uint128, Decimal, HexBinary are handled as strings
    // The validation ensures they're in the right format, no conversion needed
    
    if (Array.isArray(obj)) {
      return obj.map(item => this.performTypeConversion(item, schema, warnings));
    }
    
    if (obj && typeof obj === 'object') {
      const converted: any = {};
      for (const [key, value] of Object.entries(obj)) {
        converted[key] = this.performTypeConversion(value, schema, warnings);
      }
      return converted;
    }

    return obj;
  }

  /**
   * Create a typed config from schema
   */
  async createTypedConfig(contractName: string): Promise<{
    template: any;
    schema: any;
    errors: string[];
  }> {
    const result = {
      template: {},
      schema: null as any,
      errors: [] as string[]
    };

    try {
      // Load schema
      const schemaResult = await this.loadSchema(contractName);
      if (schemaResult.errors.length > 0) {
        result.errors.push(...schemaResult.errors);
        return result;
      }

      result.schema = schemaResult.schema;
      
      // Create template from instantiate schema
      if (result.schema?.instantiate) {
        result.template = this.createTemplateFromSchema(result.schema.instantiate);
      }
    } catch (error) {
      result.errors.push(`Failed to create typed config: ${error instanceof Error ? error.message : String(error)}`);
    }

    return result;
  }

  /**
   * Create a template object from schema
   */
  private createTemplateFromSchema(schema: any): any {
    const template: any = {};

    if (schema.properties) {
      for (const [key, propertySchema] of Object.entries(schema.properties as any)) {
        template[key] = this.createValueFromSchema(propertySchema, schema);
      }
    }

    return template;
  }

  /**
   * Create a default value from schema property
   */
  private createValueFromSchema(propertySchema: any, rootSchema: any): any {
    // Handle $ref
    if (propertySchema.$ref) {
      const refPath = propertySchema.$ref.replace('#/definitions/', '');
      const referencedSchema = rootSchema.definitions?.[refPath];
      if (referencedSchema) {
        return this.getDefaultValueForType(referencedSchema.type, referencedSchema.description);
      }
    }

    // Handle allOf
    if (propertySchema.allOf && Array.isArray(propertySchema.allOf)) {
      // Take the first schema in allOf for default value
      return this.createValueFromSchema(propertySchema.allOf[0], rootSchema);
    }

    return this.getDefaultValueForType(propertySchema.type, propertySchema.description);
  }

  /**
   * Get default value for a type
   */
  private getDefaultValueForType(type: string, description?: string): any {
    const lowerDesc = description?.toLowerCase() || '';
    
    // Smart defaults based on type and description
    switch (type) {
      case 'string':
        if (lowerDesc.includes('address')) return '{CONTRACT_NAME.WASM}';
        if (lowerDesc.includes('denom')) return 'denom_placeholder';
        if (lowerDesc.includes('hex')) return '0x';
        return 'string_placeholder';
      
      case 'integer':
        return 0;
      
      case 'boolean':
        return false;
      
      case 'array':
        return [];
      
      case 'object':
        return {};
      
      default:
        return null;
    }
  }

  /**
   * Clear caches
   */
  clearCaches(): void {
    this.schemaCache.clear();
    this.contractStorageCache.clear();
  }
}

/**
 * Convenience function to process initMsg
 */
export async function processTypedInitMsg(
  initMsg: any,
  config: TypedInitMsgConfig
): Promise<ProcessedInitMsg> {
  const manager = new TypedInitMsgManager();
  return manager.processInitMsg(initMsg, config);
}

/**
 * Convenience function to create typed config template
 */
export async function createTypedConfigTemplate(contractName: string): Promise<{
  template: any;
  schema: any;
  errors: string[];
}> {
  const manager = new TypedInitMsgManager();
  return manager.createTypedConfig(contractName);
}
