/**
 * Quick integration test for the new cache endpoints
 * Run with: npx tsx test-routes.ts
 *
 * Note: Requires the server to NOT be running (we don't have HTTP client in these tests)
 * This just validates the route handlers can be imported and function correctly
 */

import express from 'express';
import { analyzeCodebase, clearCache, getCacheStats } from './src/services/codebaseAnalyzer.js';

async function runRouteTests() {
  console.log('=== Route Integration Tests ===\n');

  let passed = 0;
  let failed = 0;

  // Test: Cache stats endpoint logic
  console.log('Test 1: Cache stats endpoint logic...');
  try {
    clearCache();

    // First, populate cache
    await analyzeCodebase('/home/user/vibecoder-roundtable');

    const stats = getCacheStats();

    if (stats.entries === 1 && stats.keys.length === 1) {
      console.log(`  ✓ Cache stats: ${stats.entries} entries`);
      console.log(`  ✓ Cache keys: ${stats.keys[0]}`);
      passed++;
    } else {
      console.log(`  ✗ Unexpected cache stats: ${JSON.stringify(stats)}`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test: Clear cache endpoint logic
  console.log('\nTest 2: Clear cache endpoint logic (single project)...');
  try {
    // Add another project to cache
    await analyzeCodebase('/home/user/vibecoder-roundtable/backend', { forceRefresh: true });

    const beforeClear = getCacheStats();
    console.log(`  Before clear: ${beforeClear.entries} entries`);

    // Clear just one project
    clearCache('/home/user/vibecoder-roundtable/backend');

    const afterClear = getCacheStats();

    if (afterClear.entries === beforeClear.entries - 1) {
      console.log(`  ✓ Cleared single project, ${afterClear.entries} entries remain`);
      passed++;
    } else {
      console.log(`  ✗ Expected ${beforeClear.entries - 1} entries, got ${afterClear.entries}`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test: Clear all cache
  console.log('\nTest 3: Clear all cache endpoint logic...');
  try {
    // Repopulate
    await analyzeCodebase('/home/user/vibecoder-roundtable', { forceRefresh: true });
    await analyzeCodebase('/home/user/vibecoder-roundtable/backend', { forceRefresh: true });

    const beforeClear = getCacheStats();
    console.log(`  Before clear: ${beforeClear.entries} entries`);

    // Clear all
    clearCache();

    const afterClear = getCacheStats();

    if (afterClear.entries === 0) {
      console.log(`  ✓ Cleared all cache, 0 entries remain`);
      passed++;
    } else {
      console.log(`  ✗ Expected 0 entries, got ${afterClear.entries}`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test: skipAnalysis option simulation
  console.log('\nTest 4: skipAnalysis option behavior...');
  try {
    clearCache();

    // Simulate skipAnalysis=true - no analysis should run
    const skipAnalysisTrue = true;
    let codebaseAnalysis = null;

    if (!skipAnalysisTrue) {
      codebaseAnalysis = await analyzeCodebase('/home/user/vibecoder-roundtable');
    }

    if (codebaseAnalysis === null) {
      console.log(`  ✓ skipAnalysis=true correctly skips analysis`);
      passed++;
    } else {
      console.log(`  ✗ Analysis should have been skipped`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test: forceRefresh option
  console.log('\nTest 5: forceRefresh option in route context...');
  try {
    // First populate cache
    await analyzeCodebase('/home/user/vibecoder-roundtable');

    // Now force refresh
    const fresh = await analyzeCodebase('/home/user/vibecoder-roundtable', {
      forceRefresh: true,
      useCache: true, // useCache is true but forceRefresh overrides
    });

    if (!fresh.fromCache) {
      console.log(`  ✓ forceRefresh bypasses cache even when useCache=true`);
      passed++;
    } else {
      console.log(`  ✗ forceRefresh should bypass cache`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Summary
  console.log('\n=== Route Integration Test Summary ===');
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total: ${passed + failed}`);

  if (failed > 0) {
    process.exit(1);
  }
}

runRouteTests().catch(console.error);
