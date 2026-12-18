/**
 * USDT Payment Gateway - Simple & Clean
 * User pays 35 USDT → Backend detects → Forwards to vault → Calls Register
 */

(function() {
  'use strict';

  const STATE = {
    provider: null,
    account: null,
    chainId: null,
    config: null,
    processing: false
  };

  // ═══════════════════════════════════════════════════════════════════════
  // INITIALIZATION
  // ═══════════════════════════════════════════════════════════════════════

  async function init() {
    const payButton = document.getElementById('wvTxPrimaryBtn');
    if (payButton) {
      payButton.textContent = 'Pay 35 USDT for Withdrawal';
      payButton.onclick = handlePayment;
    }

    // Load config from backend API
    try {
      console.log('[PAYMENT] Loading config from API...');
      const response = await fetch('/api/payment/config');
      
      if (!response.ok) {
        throw new Error(`API returned ${response.status}`);
      }
      
      const data = await response.json();
      
      if (!data.success) {
        throw new Error(data.message || 'API returned error');
      }
      
      if (!data.config) {
        throw new Error('No config returned from API');
      }
      
      STATE.config = data.config;
      console.log('[PAYMENT] Config loaded successfully');
      
    } catch (error) {
      console.error('[PAYMENT] Failed to load config from API:', error.message);
      console.warn('[PAYMENT] Payment system not ready - missing configuration');
      STATE.config = null;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // PAYMENT HANDLER
  // ═══════════════════════════════════════════════════════════════════════

  async function handlePayment() {
    if (STATE.processing) return;

    try {
      STATE.processing = true;
      updateButton('Processing...', true);

      // Check if config is loaded
      if (!STATE.config) {
        throw new Error('Payment configuration not loaded. Please try again later.');
      }

      // Check wallet connection
      if (!STATE.provider || !STATE.account) {
        throw new Error('Please connect your wallet first');
      }

      // Check chain
      if (STATE.chainId !== STATE.config.chainId) {
        await switchToBSC(STATE.config.chainId);
      }

      // Create payment request
      const createResponse = await fetch('/api/payment/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userWallet: STATE.account
        })
      });

      const createData = await createResponse.json();
      if (!createData.success) {
        throw new Error(createData.message || 'Failed to create payment');
      }

      // Send USDT transfer
      const txHash = await sendUSDT();

      // Show success
      showMessage('success', 'Payment Sent!', 
        `Transaction: ${txHash.slice(0, 10)}...${txHash.slice(-8)}<br>` +
        `The backend will automatically verify and forward your payment to the vault.`
      );

      // Poll for confirmation
      pollPaymentStatus(txHash);

    } catch (error) {
      console.error('[PAYMENT] Error:', error);
      showMessage('error', 'Payment Failed', error.message);
    } finally {
      STATE.processing = false;
      updateButton('Pay 35 USDT for Withdrawal', false);
    }
  }

  async function sendUSDT() {
    if (!STATE.config) throw new Error('Payment config not loaded');

    const amount = ethers.utils.parseUnits('35', 18);

    // USDT.transfer(gatewayAddress, amount)
    const iface = new ethers.utils.Interface([
      'function transfer(address to, uint256 amount) returns (bool)'
    ]);
    const data = iface.encodeFunctionData('transfer', [STATE.config.gatewayAddress, amount]);

    const tx = await STATE.provider.request({
      method: 'eth_sendTransaction',
      params: [{
        from: STATE.account,
        to: STATE.config.usdtAddress,
        data: data
      }]
    });

    return tx;
  }

  async function switchToBSC(chainId) {
    try {
      const chainIdHex = '0x' + chainId.toString(16);
      
      await STATE.provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainIdHex }]
      });
    } catch (error) {
      if (error.code === 4902) {
        // Chain not added, add it
        await STATE.provider.request({
          method: 'wallet_addEthereumChain',
          params: [{
            chainId: '0x' + chainId.toString(16),
            chainName: 'BNB Smart Chain',
            rpcUrls: ['https://bsc-dataseed1.binance.org'],
            nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
            blockExplorerUrls: ['https://bscscan.com']
          }]
        });
      } else {
        throw error;
      }
    }
  }

  async function pollPaymentStatus(txHash) {
    let attempts = 0;
    const maxAttempts = 60; // 5 minutes

    const interval = setInterval(async () => {
      attempts++;

      try {
        const response = await fetch(`/api/payment/verify-transaction`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            txHash: txHash,
            userWallet: STATE.account
          })
        });

        const data = await response.json();

        if (data.success && data.verified) {
          clearInterval(interval);
          showMessage('success', 'Payment Confirmed!',
            'Your payment has been verified and forwarded. You can now proceed with your withdrawal.'
          );
        }
      } catch (error) {
        // Continue polling
      }

      if (attempts >= maxAttempts) {
        clearInterval(interval);
      }
    }, 5000);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // UI HELPERS
  // ═══════════════════════════════════════════════════════════════════════

  function updateButton(text, disabled) {
    const btn = document.getElementById('wvTxPrimaryBtn');
    if (btn) {
      btn.textContent = text;
      btn.disabled = disabled;
      btn.style.opacity = disabled ? '0.6' : '1';
    }
  }

  function showMessage(type, heading, message) {
    const modal = document.getElementById('wvTxModal');
    const icon = document.getElementById('wvTxIconBox');
    const headingEl = document.getElementById('wvTxHeading');
    const messageEl = document.getElementById('wvTxMessage');

    if (modal) {
      modal.hidden = false;
      modal.style.display = 'flex';
    }

    if (icon) {
      icon.textContent = type === 'success' ? '✓' : '✕';
      icon.style.background = type === 'success' ? '#d4edda' : '#f8d7da';
      icon.style.color = type === 'success' ? '#155724' : '#721c24';
    }

    if (headingEl) headingEl.textContent = heading;
    if (messageEl) messageEl.innerHTML = message;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // EXPOSE PUBLIC API
  // ═══════════════════════════════════════════════════════════════════════

  window.WinvestPayment = {
    setState: function(provider, account, chainId) {
      STATE.provider = provider;
      STATE.account = account;
      STATE.chainId = chainId;
    }
  };

  // Initialize when DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
