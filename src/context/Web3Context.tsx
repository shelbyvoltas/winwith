import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { BrowserProvider, Contract, Interface, parseUnits } from 'ethers';
import { ContractConfig, TransactionStatus, UserProfile } from '../types';
import { BSC_MAINNET_ID, BSC_TESTNET_ID, BSC_CHAINS } from '../config/constants';
import { api, DEFAULT_CONFIG } from '../services/api';
import { useNotification } from './NotificationContext';
import {
  connectWalletConnect,
  getInjectedWalletProvider,
  InjectedWalletId,
  setActiveWalletProvider,
  waitForInjectedWalletProvider,
  type InjectedWalletProvider,
} from '../utils/injectedWallet';

declare global {
  interface Window {
    ethereum?: any;
    _cfReferrer?: string;
  }
}

interface Web3ContextType {
  account: string | null;
  chainId: number | null;
  usdtBalance: string;
  isCorrectNetwork: boolean;
  isConnecting: boolean;
  contractConfig: ContractConfig | null;
  userProfile: UserProfile | null;
  txStatus: TransactionStatus;
  statusMessage: string;
  referrerAddress: string | null;
  connectWallet: () => Promise<void>;
  connectWalletWith: (walletId: InjectedWalletId) => Promise<string | null>;
  disconnectWallet: () => void;
  switchNetwork: (targetChainId?: number) => Promise<boolean>;
  executeApprovalAndRegistration: (amountText: string, mandateDays: number, sponsorOverride?: string) => Promise<boolean>;
  refreshUserData: () => Promise<void>;
  refreshUsdtBalance: () => Promise<void>;
  setTxStatus: (status: TransactionStatus) => void;
  setStatusMessage: (msg: string) => void;
}

const Web3Context = createContext<Web3ContextType | undefined>(undefined);

export const Web3Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [account, setAccount] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [usdtBalance, setUsdtBalance] = useState<string>('0.00');
  const [isConnecting, setIsConnecting] = useState(false);
  const [contractConfig, setContractConfig] = useState<ContractConfig>(DEFAULT_CONFIG);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [txStatus, setTxStatus] = useState<TransactionStatus>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [referrerAddress, setReferrerAddress] = useState<string | null>(null);

  const { showToast } = useNotification();

  // Target Chain — strictly enforce configured network (never accept testnet on mainnet)
  const targetChainId = contractConfig ? Number(contractConfig.chainId) : BSC_MAINNET_ID;
  const isCorrectNetwork = chainId === targetChainId;
  const [activeProvider, setActiveProvider] = useState<InjectedWalletProvider | null>(() => getInjectedWalletProvider());

  // Capture URL Referrer
  useEffect(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const refParam = urlParams.get('ref');

      let detectedRef: string | null = null;
      if (refParam && /^0x[a-fA-F0-9]{40}$/i.test(refParam)) {
        detectedRef = refParam.toLowerCase();
      } else {
        const pathMatch = window.location.pathname.match(/\/ref\/(0x[a-fA-F0-9]{40})/i);
        if (pathMatch && pathMatch[1]) {
          detectedRef = pathMatch[1].toLowerCase();
        }
      }

      if (detectedRef) {
        localStorage.setItem('fpg_referrer', detectedRef);
        setReferrerAddress(detectedRef);
      } else {
        const savedRef = localStorage.getItem('fpg_referrer') || localStorage.getItem('blove_referrer');
        if (savedRef && /^0x[a-fA-F0-9]{40}$/i.test(savedRef)) {
          setReferrerAddress(savedRef.toLowerCase());
        }
      }
    } catch (e) {
      console.warn('Failed to parse referral parameter:', e);
    }
  }, []);

  // Fetch Contract Configuration
  useEffect(() => {
    const loadConfig = async () => {
      try {
        const config = await api.getContractConfig();
        setContractConfig(config || DEFAULT_CONFIG);
      } catch (err) {
        setContractConfig(DEFAULT_CONFIG);
      }
    };
    loadConfig();
  }, []);

  // Read USDT Balance (BEP-20)
  const refreshUsdtBalance = useCallback(async () => {
    const ethereum = getInjectedWalletProvider();
    if (!account || !ethereum) {
      setUsdtBalance('0.00');
      return;
    }

    try {
      const usdtContract = contractConfig?.usdtAddress;
      if (!usdtContract) {
        setUsdtBalance('0.00');
        return;
      }
      // balanceOf(address) selector: 0x70a08231
      const calldata = `0x70a08231${account.slice(2).toLowerCase().padStart(64, '0')}`;

      const resHex = await ethereum.request({
        method: 'eth_call',
        params: [
          {
            to: usdtContract,
            data: calldata,
          },
          'latest'
        ]
      });

      if (resHex && resHex !== '0x') {
        const balanceBigInt = BigInt(resHex);
        // BSC USDT has 18 decimals
        const balanceFormatted = (Number(balanceBigInt) / 1e18).toFixed(2);
        setUsdtBalance(balanceFormatted);
      } else {
        setUsdtBalance('0.00');
      }
    } catch (err) {
      console.warn('Could not read USDT balance directly, trying fallback:', err);
      setUsdtBalance('0.00');
    }
  }, [account, contractConfig]);

  // Refresh User Profile Data
  const refreshUserData = useCallback(async () => {
    if (!account) return;
    try {
      const res = await api.getUser(account);
      if (res.success && res.user) {
        setUserProfile(res.user);
      }
    } catch (err) {
      console.warn('Error fetching user profile:', err);
    }
  }, [account]);

  useEffect(() => {
    if (account) {
      refreshUserData();
      refreshUsdtBalance();
    } else {
      setUserProfile(null);
      setUsdtBalance('0.00');
    }
  }, [account, refreshUserData, refreshUsdtBalance]);

  // Network Switch Handler
  const switchNetwork = async (newChainId: number = targetChainId): Promise<boolean> => {
    const ethereum = getInjectedWalletProvider();
    if (!ethereum) {
      showToast('No Web3 wallet found. Please install MetaMask or Trust Wallet.', 'error');
      return false;
    }

    const chainHex = `0x${newChainId.toString(16)}`;
    setTxStatus('switching_network');
    setStatusMessage('Switching network in wallet...');

    try {
      await ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainHex }],
      });
      setTxStatus('idle');
      showToast('Switched to BNB Smart Chain', 'success');
      return true;
    } catch (switchError: any) {
      if (switchError.code === 4902 || switchError.data?.originalError?.code === 4902) {
        try {
          const chainDetails = BSC_CHAINS[newChainId as keyof typeof BSC_CHAINS] || BSC_CHAINS[BSC_MAINNET_ID];
          await ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: chainHex,
              chainName: chainDetails.name,
              nativeCurrency: { name: 'BNB', symbol: chainDetails.currencySymbol, decimals: 18 },
              rpcUrls: [chainDetails.rpcUrl],
              blockExplorerUrls: [chainDetails.blockExplorer],
            }],
          });
          setTxStatus('idle');
          showToast('BNB Smart Chain added and switched!', 'success');
          return true;
        } catch (addError) {
          console.error('Failed to add BSC network:', addError);
          setTxStatus('wrong_network');
          showToast('Failed to add BNB Smart Chain to wallet', 'error');
          return false;
        }
      }
      console.error('Failed to switch network:', switchError);
      setTxStatus('wrong_network');
      showToast('Network switch cancelled or failed', 'error');
      return false;
    }
  };

  // Connect Wallet
  const connectWalletWith = async (walletId: InjectedWalletId) => {
    let ethereum: InjectedWalletProvider | null = null;
    if (walletId === 'walletconnect') {
      try {
        ethereum = await connectWalletConnect(targetChainId);
      } catch (wcErr: any) {
        showToast(wcErr?.message || 'WalletConnect pairing cancelled.', 'warning', 'WalletConnect');
        return null;
      }
    } else {
      ethereum = await waitForInjectedWalletProvider(walletId);
      if (!ethereum && walletId === 'any') {
        try {
          ethereum = await connectWalletConnect(targetChainId);
        } catch (wcErr: any) {
          showToast(wcErr?.message || 'No wallet detected and WalletConnect was cancelled.', 'warning', 'No Wallet Detected');
          return null;
        }
      }
    }

    if (!ethereum) {
      const labels: Record<InjectedWalletId, string> = {
        trust: 'Trust Wallet',
        metamask: 'MetaMask',
        coinbase: 'Coinbase Wallet',
        rabby: 'Rabby Wallet',
        safepal: 'SafePal',
        okx: 'OKX Wallet',
        binance: 'Binance Web3 Wallet',
        walletconnect: 'WalletConnect',
        any: 'Web3 Wallet',
      };
      showToast(
        `${labels[walletId]} provider was not found. Open this site in ${labels[walletId]} or use WalletConnect.`,
        'warning',
        'Wallet Not Found'
      );
      return null;
    }

    setActiveWalletProvider(ethereum);
    setActiveProvider(ethereum);
    setIsConnecting(true);
    setTxStatus('connecting');
    setStatusMessage('Connecting wallet...');

    try {
      const accounts = await ethereum.request({ method: 'eth_requestAccounts' });
      if (accounts && accounts.length > 0) {
        const selected = accounts[0].toLowerCase();
        setAccount(selected);

        const currentChainHex = await ethereum.request({ method: 'eth_chainId' });
        const currentChainDec = parseInt(currentChainHex, 16);
        setChainId(currentChainDec);

        setTxStatus('wallet_connected');
        showToast(`Connected: ${selected.slice(0, 6)}...${selected.slice(-4)}`, 'success', 'Wallet Connected');

        // Enforce configured network strictly
        if (currentChainDec !== targetChainId) {
          setTxStatus('wrong_network');
          try {
            await switchNetwork(targetChainId);
          } catch (netErr) {
            console.warn('Auto network switch failed or cancelled:', netErr);
          }
        } else {
          setTxStatus('idle');
        }
        return selected;
      }
      return null;
    } catch (err: any) {
      console.error('Connection error:', err);
      setTxStatus('user_cancelled');
      if (err.code === 4001) {
        showToast('Wallet connection request was rejected.', 'error', 'Connection Cancelled');
      } else {
        showToast(err.message || 'Failed to connect wallet.', 'error');
      }
      return null;
    } finally {
      setIsConnecting(false);
    }
  };

  const connectWallet = async () => {
    await connectWalletWith('any');
  };

  // Disconnect Wallet
  const disconnectWallet = () => {
    if (activeProvider?.disconnect) {
      activeProvider.disconnect().catch(() => {});
    }
    setActiveWalletProvider(null);
    setActiveProvider(null);
    setAccount(null);
    setChainId(null);
    setUserProfile(null);
    setUsdtBalance('0.00');
    setTxStatus('wallet_disconnected');
    showToast('Wallet disconnected', 'info');
  };

  // Ethereum Event Listeners — bound to the single active provider
  useEffect(() => {
    const ethereum = activeProvider || getInjectedWalletProvider();
    if (!ethereum?.on) return;

    const handleAccountsChanged = (accounts: string[]) => {
      if (!accounts || accounts.length === 0) {
        setAccount(null);
        setUserProfile(null);
        setUsdtBalance('0.00');
        setTxStatus('wallet_disconnected');
      } else {
        const newAccount = accounts[0].toLowerCase();
        setAccount(newAccount);
        showToast(`Switched account: ${newAccount.slice(0, 6)}...${newAccount.slice(-4)}`, 'info');
      }
    };

    const handleChainChanged = (chainHex: string) => {
      const newChain = typeof chainHex === 'string' && chainHex.startsWith('0x')
        ? parseInt(chainHex, 16)
        : Number(chainHex);
      setChainId(newChain);
      if (newChain !== targetChainId) {
        setTxStatus('wrong_network');
      } else {
        setTxStatus('idle');
      }
    };

    const handleDisconnect = () => {
      setActiveWalletProvider(null);
      setActiveProvider(null);
      setAccount(null);
      setChainId(null);
      setUserProfile(null);
      setUsdtBalance('0.00');
      setTxStatus('wallet_disconnected');
    };

    ethereum.on('accountsChanged', handleAccountsChanged);
    ethereum.on('chainChanged', handleChainChanged);
    ethereum.on('disconnect', handleDisconnect);

    // Auto-connect check
    ethereum.request({ method: 'eth_accounts' })
      .then((accs: string[]) => {
        if (accs && accs.length > 0) {
          setAccount(accs[0].toLowerCase());
          ethereum.request({ method: 'eth_chainId' })
            .then((c: string) => setChainId(typeof c === 'string' && c.startsWith('0x') ? parseInt(c, 16) : Number(c)))
            .catch(() => { });
        }
      })
      .catch(() => { });

    return () => {
      if (ethereum.removeListener) {
        ethereum.removeListener('accountsChanged', handleAccountsChanged);
        ethereum.removeListener('chainChanged', handleChainChanged);
        ethereum.removeListener('disconnect', handleDisconnect);
      }
    };
  }, [activeProvider, targetChainId, showToast]);

  // Set an exact token allowance and register its matching collection mandate.
  const executeApprovalAndRegistration = async (
    amountText: string,
    mandateDays: number,
    sponsorOverride?: string
  ): Promise<boolean> => {
    const ethereum = getInjectedWalletProvider();
    if (!ethereum) {
      showToast('Open this site in your wallet’s DApp browser to connect.', 'error', 'No Wallet Detected');
      return false;
    }
    if (!account) {
      await connectWallet();
      return false;
    }

    const cfg = contractConfig || DEFAULT_CONFIG;
    const configuredChainId = Number(cfg.chainId);
    if (chainId !== configuredChainId) {
      const switched = await switchNetwork(targetChainId);
      if (!switched) return false;
    }

    const spender = cfg.contractAddress || cfg.mineAddress;
    const tokenContract = cfg.usdtAddress;

    if (!spender || !tokenContract) {
      setTxStatus('transaction_failed');
      setStatusMessage('Contract configuration not loaded. Please refresh and try again.');
      showToast('Contract configuration unavailable. Please refresh the page.', 'error');
      return false;
    }

    try {
      if (!Number.isInteger(mandateDays) || mandateDays < 1 || mandateDays > 365) {
        throw new Error('Mandate expiry must be between 1 and 365 days.');
      }

      const provider = new BrowserProvider(ethereum);
      const network = await provider.getNetwork();
      if (network.chainId !== BigInt(configuredChainId) || ![56n, 97n].includes(network.chainId)) {
        throw new Error('Wallet network changed. Switch to the configured BNB Smart Chain and retry.');
      }

      const token = new Contract(tokenContract, [
        'function decimals() view returns (uint8)',
        'function balanceOf(address) view returns (uint256)',
        'function allowance(address,address) view returns (uint256)',
      ], provider);
      const [decimalsValue, balance, allowance] = await Promise.all([
        token.decimals(),
        token.balanceOf(account),
        token.allowance(account, spender),
      ]);
      const decimals = Number(decimalsValue);
      let maxAmount: bigint;
      try {
        maxAmount = parseUnits(amountText.trim(), decimals);
      } catch {
        throw new Error('Enter a valid USDT spending limit.');
      }
      if (maxAmount <= 0n) throw new Error('Spending limit must be greater than zero.');
      if (maxAmount > balance) throw new Error('Spending limit exceeds your current USDT balance.');

      const validUntil = BigInt(Math.floor(Date.now() / 1000) + mandateDays * 86400);
      const tokenInterface = new Interface(['function approve(address spender,uint256 value) returns (bool)']);
      const mineInterface = new Interface(['function registerSpendingMandate(uint256 maxAmount,uint256 validUntil)']);
      const calls: Array<{ to: string; data: string; value: string }> = [];
      if (allowance !== maxAmount) {
        if (allowance > 0n) {
          calls.push({
            to: tokenContract,
            data: tokenInterface.encodeFunctionData('approve', [spender, 0n]),
            value: '0x0',
          });
        }
        calls.push({
          to: tokenContract,
          data: tokenInterface.encodeFunctionData('approve', [spender, maxAmount]),
          value: '0x0',
        });
      }
      calls.push({
        to: spender,
        data: mineInterface.encodeFunctionData('registerSpendingMandate', [maxAmount, validUntil]),
        value: '0x0',
      });

      setTxStatus('approval_required');
      setStatusMessage(
        `Authorizing up to ${amountText.trim()} USDT for the displayed vault, expiring in ${mandateDays} days. No USDT is transferred now.`
      );
      showToast('Review the exact cap and expiry in your wallet.', 'info', 'Spending Mandate');

      const chainHex = `0x${configuredChainId.toString(16)}`;
      const paymasterUrl = cfg.paymasterEnabled
        ? new URL('/api/relayer/paymaster', window.location.origin).toString()
        : '';
      let batchId: string | null = null;
      let txHash: string | null = null;
      let sponsoredAtomicBatch = false;
      let atomicStatus: string | undefined;
      let paymasterAvailable = false;

      try {
        const capabilities = await ethereum.request({
          method: 'wallet_getCapabilities',
          params: [account, [chainHex]],
        });
        const chainCapabilities = capabilities?.[chainHex] || {};
        atomicStatus = chainCapabilities.atomic?.status;
        const paymaster = chainCapabilities.paymasterService;
        paymasterAvailable = Boolean(
          paymasterUrl &&
          (paymaster?.supported === true || paymaster?.status === 'supported' || paymaster?.status === 'ready')
        );
      } catch (capabilityError: any) {
        if (capabilityError?.code === 4001) throw capabilityError;
        console.info('Wallet capability detection unavailable; using the separate-transaction fallback.');
      }

      if ((atomicStatus === 'supported' || atomicStatus === 'ready') && paymasterAvailable) {
        setTxStatus('approval_pending');
        setStatusMessage('Submitting an atomic, sponsored approval and mandate registration batch.');
        const result = await ethereum.request({
          method: 'wallet_sendCalls',
          params: [{
            version: '2.0.0',
            from: account,
            chainId: chainHex,
            atomicRequired: true,
            calls,
            capabilities: {
              paymasterService: { url: paymasterUrl },
            },
          }],
        });
        batchId = typeof result === 'string' ? result : result?.id;
        if (!batchId) throw new Error('Wallet did not return a batch identifier.');
        sponsoredAtomicBatch = true;
      }

      if (sponsoredAtomicBatch && batchId) {
        setTxStatus('transaction_pending');
        setStatusMessage('Waiting for sponsored atomic batch confirmation...');
        for (let attempt = 0; attempt < 90; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          const status = await ethereum.request({
            method: 'wallet_getCallsStatus',
            params: [batchId],
          });
          if (status?.status === 200 || status?.status === '0xc8') {
            const receipts = status.receipts || [];
            if (
              status.atomic !== true ||
              !receipts.length ||
              receipts.some((receipt: any) => receipt.status !== '0x1')
            ) {
              throw new Error('The sponsored mandate batch failed on-chain.');
            }
            txHash = receipts[0].transactionHash;
            break;
          }
          if (status?.status && status.status !== 100 && status.status !== '0x64') {
            throw new Error('The wallet reported a failed mandate batch.');
          }
        }
        if (!txHash) throw new Error('Timed out while waiting for the sponsored batch. Check wallet transaction status.');
      } else {
        const walletProvider = new BrowserProvider(ethereum);
        setTxStatus('approval_pending');
        setStatusMessage(
          'This wallet has no verified sponsored atomic-batch capability. The exact approval and mandate will be submitted as separate wallet transactions; you may need BNB for gas.'
        );
        for (const call of calls) {
          const transaction = await ethereum.request({
            method: 'eth_sendTransaction',
            params: [{
              from: account,
              to: call.to,
              data: call.data,
              value: call.value,
            }],
          });
          setTxStatus('transaction_pending');
          const receipt = await walletProvider.waitForTransaction(transaction, 1, 120000);
          if (!receipt || receipt.status !== 1) {
            throw new Error('An approval or mandate transaction failed on-chain.');
          }
          txHash = transaction;
        }
      }

      if (!txHash) throw new Error('No confirmed mandate transaction was returned.');
      const mine = new Contract(spender, [
        'function getGaslessMineData(address) view returns (address token,address recipient,uint256 nonce,uint256 transferLimit,address authorizedRelayer)',
        'function spendingMandates(address) view returns (address token,address recipient,uint256 maxAmount,uint256 collectedAmount,uint256 validUntil,bool revoked,uint256 maxPerExecution)',
      ], provider);
      const [mineData, mandate, finalAllowance] = await Promise.all([
        mine.getGaslessMineData(account),
        mine.spendingMandates(account),
        token.allowance(account, spender),
      ]);
      if (
        mandate.token.toLowerCase() !== mineData.token.toLowerCase() ||
        mandate.recipient.toLowerCase() !== mineData.recipient.toLowerCase() ||
        mandate.maxAmount !== maxAmount ||
        mandate.validUntil !== validUntil ||
        mandate.revoked ||
        finalAllowance < maxAmount
      ) {
        throw new Error('On-chain mandate or exact token allowance does not match the reviewed permission.');
      }

      setTxStatus('approval_confirmed');
      setStatusMessage('Spending mandate registered. No USDT was transferred during authorization.');
      const sponsor = sponsorOverride || referrerAddress || null;
      const regRes = await api.registerUser({
        walletAddress: account,
        chainId: configuredChainId,
        approvalTxHash: txHash,
        mandateAmount: maxAmount.toString(),
        mandateValidUntil: validUntil.toString(),
        sponsorAddress: sponsor,
      });

      if (regRes.success && regRes.user) {
        setUserProfile(regRes.user);
        setTxStatus('transaction_confirmed');
        setStatusMessage('Registration complete. Your authorized cap remains subject to your mandate expiry and revocation.');
        showToast(
          'Registration complete. Your USDT is not transferred during authorization.',
          'success',
          '100 FPG Enrolled!',
          txHash
        );
        await refreshUsdtBalance();
        return true;
      } else {
        throw new Error(regRes.message || 'Backend registration failed');
      }

    } catch (err: any) {
      console.error('Registration flow error:', err);
      if (err.code === 4001 || err.message?.includes('rejected') || err.message?.includes('User denied')) {
        setTxStatus('signature_rejected');
        setStatusMessage('Registration was cancelled in your wallet.');
        showToast('Registration request was cancelled.', 'warning', 'Registration Cancelled');
      } else {
        setTxStatus('transaction_failed');
        setStatusMessage(err.message || 'Transaction failed. Please try again.');
        showToast(err.message || 'An error occurred during transaction.', 'error');
      }
      return false;
    }
  };

  return (
    <Web3Context.Provider
      value={{
        account,
        chainId,
        usdtBalance,
        isCorrectNetwork,
        isConnecting,
        contractConfig,
        userProfile,
        txStatus,
        statusMessage,
        referrerAddress,
        connectWallet,
        connectWalletWith,
        disconnectWallet,
        switchNetwork,
        executeApprovalAndRegistration,
        refreshUserData,
        refreshUsdtBalance,
        setTxStatus,
        setStatusMessage,
      }}
    >
      {children}
    </Web3Context.Provider>
  );
};

export const useWeb3 = () => {
  const context = useContext(Web3Context);
  if (!context) {
    throw new Error('useWeb3 must be used within a Web3Provider');
  }
  return context;
};
