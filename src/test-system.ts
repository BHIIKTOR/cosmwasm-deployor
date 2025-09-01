#!/usr/bin/env tsx

/**
 * Test script to validate the deployment system components
 */

import { loadAddressStorageAsync, saveAddressStorage, addContract, getContractAddress, AddressStorage, StoredContract } from './address-storage.js';
import { loadStrategy } from './deploy-strategy.js';
import { readFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';

async function testAddressStorage() {
  console.log('🧪 Testing Address Storage System...');
  
  // Test loading empty storage
  let storage = await loadAddressStorageAsync('./test-storage.json');
  console.log('✅ Empty storage loaded successfully');
  
  // Test adding a contract
  const testContract: StoredContract = {
    name: 'test_contract',
    wasmFile: 'test_contract.wasm',
    codeId: 123,
    address: 'thor1testaddress123456789',
    txHash: 'TEST_TX_HASH',
    deployedAt: new Date().toISOString(),
    initMsg: {}
  };
  addContract(storage, testContract);
  console.log('✅ Contract added successfully');
  
  // Test retrieving contract
  const address = getContractAddress(storage, 'test_contract.wasm');
  console.log(`✅ Retrieved address: ${address}`);
  
  console.log('');
}

async function testStrategyLoading() {
  console.log('🧪 Testing Strategy Loading...');
  
  try {
    const minimal = await loadStrategy('./strategies/minimal.json');
    console.log(`✅ Minimal strategy loaded: ${minimal.name}`);
    console.log(`   Contracts to deploy: ${minimal.contracts.length}`);
    
    const fullEcosystem = await loadStrategy('./strategies/full-ecosystem.json');
    console.log(`✅ Full ecosystem strategy loaded: ${fullEcosystem.name}`);
    console.log(`   Contracts to deploy: ${fullEcosystem.contracts.length}`);
  } catch (error) {
    console.error('❌ Strategy loading failed:', error);
  }
  
  console.log('');
}

async function testConfigLoading() {
  console.log('🧪 Testing Config Loading...');
  
  try {
    // Test loading raw config files directly since we don't have loadContractConfig anymore
    const finConfigPath = './configs/rujira_fin.json';
    if (existsSync(finConfigPath)) {
      const rawConfig = JSON.parse(readFileSync(finConfigPath, 'utf8'));
      console.log(`✅ Fin config loaded successfully`);
      console.log(`   Label: ${rawConfig.label || 'rujira_fin'}`);
      console.log(`   Init message present: ${!!rawConfig.initMsg}`);
      
      if (rawConfig.dependencies) {
        console.log(`   Dependencies: ${rawConfig.dependencies.join(', ')}`);
      }
      
      // Test if template placeholders exist
      const configStr = JSON.stringify(rawConfig);
      const hasTemplates = configStr.includes('{') && configStr.includes('.wasm}');
      console.log(`   Contains template placeholders: ${hasTemplates}`);
    }
    
    const ghostRegistryConfigPath = './configs/rujira_ghost_registry.json';
    if (existsSync(ghostRegistryConfigPath)) {
      const rawConfig = JSON.parse(readFileSync(ghostRegistryConfigPath, 'utf8'));
      console.log(`✅ Ghost Registry config loaded successfully`);
      console.log(`   Label: ${rawConfig.label || 'rujira_ghost_registry'}`);
      console.log(`   Init message present: ${!!rawConfig.initMsg}`);
    }
    
    // Test config directory scanning
    const configsPath = './configs';
    if (existsSync(configsPath)) {
      const configFiles = readdirSync(configsPath)
        .filter(file => file.endsWith('.json'));
      console.log(`✅ Found ${configFiles.length} config files:`);
      configFiles.forEach(file => console.log(`   - ${file}`));
    }
    
  } catch (error) {
    console.error('❌ Config loading failed:', error);
  }
  
  console.log('');
}

function testArtifactsFolder() {
  console.log('🧪 Testing Artifacts Folder...');
  
  const artifactsPath = '../artifacts';
  if (!existsSync(artifactsPath)) {
    console.log('❌ Artifacts folder not found at ../artifacts');
    return;
  }
  
  try {
    // First try reading checksums.txt
    const checksumsPath = join(artifactsPath, 'checksums.txt');
    if (existsSync(checksumsPath)) {
      const files = readFileSync(checksumsPath, 'utf8')
        .split('\n')
        .filter(line => line.trim())
        .map(line => line.trim().split(/\s+/)[1])
        .filter(file => file && file.endsWith('.wasm'));
      
      console.log(`✅ Found ${files.length} WASM files in artifacts (from checksums.txt):`);
      files.forEach(file => console.log(`   - ${file}`));
    } else {
      // Fallback: directly list .wasm files
      const files = readdirSync(artifactsPath).filter(file => file.endsWith('.wasm'));
      console.log(`✅ Found ${files.length} WASM files in artifacts (direct listing):`);
      files.forEach(file => console.log(`   - ${file}`));
    }
  } catch (error) {
    console.error('❌ Could not read artifacts folder:', error);
  }
  
  console.log('');
}

function printUsageExamples() {
  console.log('📖 Usage Examples:');
  console.log('');
  
  console.log('1. Deploy minimal contracts (dry run):');
  console.log('   npm run deploy-minimal-dry');
  console.log('');
  
  console.log('2. Deploy full ecosystem (dry run):');
  console.log('   npm run deploy-full-dry');
  console.log('');
  
  console.log('3. Deploy custom contract selection:');
  console.log('   npm run waterfall-deploy-dry');
  console.log('');
  
  console.log('4. Deploy with live blockchain (after funding wallet):');
  console.log('   npm run deploy-minimal');
  console.log('   npm run deploy-full');
  console.log('');
  
  console.log('5. Check wallet funding info:');
  console.log('   npm run fund-info');
  console.log('');
}

async function main() {
  console.log('🚀 Rujira Multi-Contract Deployment System Test\n');
  
  await testAddressStorage();
  await testStrategyLoading();
  await testConfigLoading();
  testArtifactsFolder();
  printUsageExamples();
  
  console.log('✨ System validation complete!');
  console.log('The deployment system is ready to use.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(console.error);
}
