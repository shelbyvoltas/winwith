#!/usr/bin/env node

/**
 * Get Admin JWT Token
 * 
 * This script logs in to the admin panel and retrieves a JWT token
 * that can be used for authenticated API requests.
 * 
 * Usage:
 *   node scripts/get-admin-token.js
 * 
 * The token will be displayed and can be added to your .env file as:
 *   ADMIN_JWT_TOKEN=<token>
 */

const fetch = require('node-fetch');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m'
};

function log(msg, color = 'reset') {
  console.log(`${colors[color]}${msg}${colors.reset}`);
}

async function main() {
  console.log('');
  log('═══ Get Admin JWT Token ═══', 'bright');
  console.log('');
  
  const backendUrl = process.env.BACKEND_URL || 'http://localhost:3000';
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  
  if (!username || !password) {
    log('❌ ADMIN_USERNAME or ADMIN_PASSWORD not set in .env', 'red');
    process.exit(1);
  }
  
  log(`Backend: ${backendUrl}`, 'cyan');
  log(`Username: ${username}`, 'cyan');
  console.log('');
  
  try {
    log('Logging in...', 'cyan');
    
    const response = await fetch(`${backendUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    
    const result = await response.json();
    
    if (!response.ok || !result.success) {
      log('❌ Login failed', 'red');
      log(`Message: ${result.message}`, 'yellow');
      process.exit(1);
    }
    
    log('✅ Login successful!', 'green');
    console.log('');
    log('Your JWT token:', 'bright');
    console.log(result.token);
    console.log('');
    log('Add this to your .env file:', 'cyan');
    console.log(`ADMIN_JWT_TOKEN=${result.token}`);
    console.log('');
    
    log('Token details:', 'bright');
    log(`Role: ${result.admin.role}`, 'cyan');
    log(`Email: ${result.admin.email || 'N/A'}`, 'cyan');
    log(`Last login: ${result.admin.lastLogin || 'N/A'}`, 'cyan');
    console.log('');
    
  } catch (error) {
    log('❌ Error:', 'red');
    console.error(error.message);
    process.exit(1);
  }
}

main();
