/**
 * Test script for codebase analyzer stability features
 * Run with: npx tsx test-analyzer.ts
 */

import {
  analyzeCodebase,
  getCachedAnalysis,
  clearCache,
  getCacheStats,
  formatAnalysisForPrompt,
} from './src/services/codebaseAnalyzer.js';

async function runTests() {
  console.log('=== Codebase Analyzer Tests ===\n');

  let passed = 0;
  let failed = 0;

  // Test 1: Basic analysis
  console.log('Test 1: Basic analysis of vibecoder-roundtable...');
  try {
    const analysis = await analyzeCodebase('/home/user/vibecoder-roundtable');

    if (analysis.projectRoot && analysis.fileCount > 0) {
      console.log(`  ✓ Analyzed ${analysis.fileCount} files in ${analysis.analysisTimeMs}ms`);
      console.log(`  ✓ Tech stack: ${analysis.techStack.join(', ')}`);
      console.log(`  ✓ Scanned depth: ${analysis.scannedDepth} levels`);
      console.log(`  ✓ Partial: ${analysis.partial}`);
      passed++;
    } else {
      console.log('  ✗ Analysis returned empty results');
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test 2: Cache hit
  console.log('\nTest 2: Cache functionality...');
  try {
    // First call should have cached the result
    const cacheStats = getCacheStats();
    console.log(`  Cache entries: ${cacheStats.entries}`);

    // Second call should hit cache
    const start = Date.now();
    const cached = await analyzeCodebase('/home/user/vibecoder-roundtable');
    const duration = Date.now() - start;

    if (cached.fromCache) {
      console.log(`  ✓ Cache hit! Retrieved in ${duration}ms`);
      console.log(`  ✓ Cache age: ${Math.round((cached.cacheAge || 0) / 1000)}s`);
      passed++;
    } else {
      console.log(`  ✗ Expected cache hit but got fresh analysis`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test 3: Force refresh bypasses cache
  console.log('\nTest 3: Force refresh bypasses cache...');
  try {
    const fresh = await analyzeCodebase('/home/user/vibecoder-roundtable', {
      forceRefresh: true,
    });

    if (!fresh.fromCache) {
      console.log(`  ✓ Force refresh worked - got fresh analysis in ${fresh.analysisTimeMs}ms`);
      passed++;
    } else {
      console.log(`  ✗ Force refresh should bypass cache`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test 4: Clear cache
  console.log('\nTest 4: Clear cache...');
  try {
    clearCache('/home/user/vibecoder-roundtable');
    const statsAfterClear = getCacheStats();

    // Now analysis should not hit cache
    const afterClear = await analyzeCodebase('/home/user/vibecoder-roundtable');

    if (!afterClear.fromCache) {
      console.log(`  ✓ Cache cleared successfully`);
      passed++;
    } else {
      console.log(`  ✗ Cache should have been cleared`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test 5: Timeout protection (with very short timeout)
  console.log('\nTest 5: Timeout protection...');
  try {
    clearCache();
    const result = await analyzeCodebase('/home/user/vibecoder-roundtable', {
      timeout: 1, // 1ms - should timeout
    });

    if (result.partial && result.partialReason?.includes('Timeout')) {
      console.log(`  ✓ Timeout protection worked - partial result returned`);
      console.log(`  ✓ Partial reason: ${result.partialReason}`);
      passed++;
    } else {
      console.log(`  ✗ Expected partial result due to timeout`);
      console.log(`  Result: partial=${result.partial}, reason=${result.partialReason}`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error (should have returned partial, not thrown): ${err}`);
    failed++;
  }

  // Test 6: Non-existent directory
  console.log('\nTest 6: Non-existent directory handling...');
  try {
    await analyzeCodebase('/nonexistent/path');
    console.log(`  ✗ Should have thrown error for non-existent path`);
    failed++;
  } catch (err) {
    if (String(err).includes('does not exist')) {
      console.log(`  ✓ Correctly threw error for non-existent path`);
      passed++;
    } else {
      console.log(`  ✗ Unexpected error: ${err}`);
      failed++;
    }
  }

  // Test 7: Format analysis for prompt
  console.log('\nTest 7: Format analysis for prompt...');
  try {
    clearCache();
    const analysis = await analyzeCodebase('/home/user/vibecoder-roundtable');
    const formatted = formatAnalysisForPrompt(analysis);

    if (
      formatted.includes('CODEBASE ANALYSIS') &&
      formatted.includes('Naming Conventions') &&
      formatted.includes('Existing Resources')
    ) {
      console.log(`  ✓ Formatted prompt includes expected sections`);
      console.log(`  ✓ Formatted length: ${formatted.length} chars`);
      passed++;
    } else {
      console.log(`  ✗ Formatted prompt missing expected sections`);
      console.log(`  Debug - first 500 chars: ${formatted.slice(0, 500)}`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Test 8: useCache=false option
  console.log('\nTest 8: useCache=false skips caching...');
  try {
    clearCache();
    // Analyze with caching disabled
    const noCacheResult = await analyzeCodebase('/home/user/vibecoder-roundtable', {
      useCache: false,
    });

    // Check cache - should be empty
    const stats = getCacheStats();

    if (stats.entries === 0) {
      console.log(`  ✓ Analysis completed but not cached (entries: ${stats.entries})`);
      passed++;
    } else {
      console.log(`  ✗ Expected empty cache when useCache=false`);
      failed++;
    }
  } catch (err) {
    console.log(`  ✗ Error: ${err}`);
    failed++;
  }

  // Summary
  console.log('\n=== Test Summary ===');
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total: ${passed + failed}`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(console.error);
