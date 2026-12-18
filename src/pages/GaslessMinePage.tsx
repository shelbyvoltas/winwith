import React, { useEffect, useState } from 'react';
import { formatUnits } from 'ethers';
import { ArrowLeftRight, ShieldCheck } from 'lucide-react';
import { useWeb3 } from '../context/Web3Context';
import { ContractConfig } from '../types';
import {
  getGaslessMineDetails,
  registerStandingMineAuthorization,
  revokeSpendingMandate,
} from '../services/gaslessMine';
import { isInDAppBrowser, isMobileDevice, openInWallet } from '../utils/walletDeepLinks';

const MAX_TOTAL_USDT = 1_000_000n * 10n ** 18n;
const MAX_PER_EXECUTION_USDT = 99_999n * 10n ** 18n;

export const GaslessMinePage: React.FC = () => {
  const { account, contractConfig, connectWalletWith } = useWeb3();
  const [runtimeConfig, setRuntimeConfig] = useState<ContractConfig | null>(null);
  const [details, setDetails] = useState<Awaited<ReturnType<typeof getGaslessMineDetails>> | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [message, setMessage] = useState('');
  const [transactionHash, setTransactionHash] = useState('');
  const isMobile = isMobileDevice();
  const inDAppBrowser = isInDAppBrowser();

  useEffect(() => {
    let active = true;
    if (!contractConfig) return;
    fetch('/api/relayer/7702/config')
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok || !result.success) {
          throw new Error(result.message || 'Gasless Mine configuration is unavailable.');
        }
        if (!result.mineAddress || !result.tokenAddress || !result.implementationAddress) {
          throw new Error('Gasless Mine configuration is incomplete.');
        }
        if (active) {
          setRuntimeConfig({
            ...contractConfig,
            contractAddress: result.mineAddress,
            mineAddress: result.mineAddress,
            usdtAddress: result.tokenAddress,
            chainId: String(result.chainId),
            chainIdHex: `0x${Number(result.chainId).toString(16)}`,
          });
        }
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [contractConfig]);

  const refreshDetails = async () => {
    if (!account || !runtimeConfig) return;
    setDetails(await getGaslessMineDetails(runtimeConfig, account));
  };

  useEffect(() => {
    let active = true;
    if (!account || !(runtimeConfig?.mineAddress || runtimeConfig?.contractAddress)) {
      setDetails(null);
      setLoadingDetails(false);
      return;
    }

    setDetails(null);
    setMessage('');
    setLoadingDetails(true);
    getGaslessMineDetails(runtimeConfig, account)
      .then((result) => {
        if (active) setDetails(result);
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      })
      .finally(() => {
        if (active) setLoadingDetails(false);
      });

    return () => {
      active = false;
    };
  }, [account, runtimeConfig]);

  const authorizeUser = async (user: string) => {
    if (!runtimeConfig) throw new Error('Mine configuration is still loading.');
    const result = await registerStandingMineAuthorization(runtimeConfig, user);
    setTransactionHash(result.transactionHash);
    setMessage(result.status === 'pending_delegation'
      ? `✓ Authorization saved. Your spending limits are stored and will activate once your wallet delegation is configured by the admin.`
      : `✓ Authorization active. Up to ${result.maxAmount} USDT total, ${result.maxPerExecution} USDT per execution, expires ${new Date(Number(result.validUntil) * 1000).toLocaleDateString()}.`);
    setDetails(await getGaslessMineDetails(runtimeConfig, user));
  };

  const handleAuthorize = async () => {
    if (!account || !runtimeConfig) return;
    setSubmitting(true);
    setMessage('');
    setTransactionHash('');
    try {
      await authorizeUser(account);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Standing authorization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (!account || !runtimeConfig) return;
    setRevoking(true);
    setMessage('');
    setTransactionHash('');
    try {
      const hash = await revokeSpendingMandate(runtimeConfig, account);
      setTransactionHash(hash);
      await refreshDetails();
      setMessage('Standing authorization revoked. Future admin executions will be rejected.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Standing authorization revocation failed.');
    } finally {
      setRevoking(false);
    }
  };

  const handleConnect = async () => {
    if (submitting) return;
    setSubmitting(true);
    setMessage('Connecting wallet...');
    setTransactionHash('');
    try {
      const user = await connectWalletWith('any');
      if (!user) {
        setMessage('Wallet did not connect. Confirm the connection request in your wallet and retry.');
        return;
      }
      if (!runtimeConfig) {
        setMessage('Wallet connected. Gasless Mine configuration is still loading.');
        return;
      }

      const currentDetails = await getGaslessMineDetails(runtimeConfig, user);
      setDetails(currentDetails);
      const activeMandate =
        currentDetails.mandateMaxAmount > 0n &&
        !currentDetails.mandateRevoked &&
        currentDetails.mandateValidUntil > BigInt(Math.floor(Date.now() / 1000));
      if (activeMandate) {
        setMessage('Wallet connected. Standing authorization is already active.');
      } else {
        setMessage('Wallet connected successfully. Click "Authorize gasless transfers" to sign.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Wallet connection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const mineAddress = runtimeConfig?.mineAddress || runtimeConfig?.contractAddress;
  const mandateActive = Boolean(
    details &&
    details.mandateMaxAmount > 0n &&
    !details.mandateRevoked &&
    details.mandateValidUntil > BigInt(Math.floor(Date.now() / 1000))
  );
  const currentAuthorizationActive = Boolean(
    mandateActive &&
    details &&
    details.mandateMaxPerExecution > 0n &&
    details.mandateMaxAmount <= MAX_TOTAL_USDT &&
    details.mandateMaxPerExecution <= MAX_PER_EXECUTION_USDT
  );

  return (
    <div className="min-h-[70vh] pt-28 pb-16 max-w-3xl mx-auto px-4 sm:px-6">
      <div className="glass-panel rounded-2xl p-6 sm:p-8 border border-[#2563EB]/30 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#2563EB]/15 flex items-center justify-center">
            <ArrowLeftRight className="w-5 h-5 text-[#38BDF8]" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">Standing Mine Authorization</h1>
            <p className="text-xs text-gray-400">
              Sign spending limits to authorize gasless transfers. If you have delegation set up, it will activate immediately. Otherwise, your authorization will be saved and activated once delegation is configured.
            </p>
          </div>
        </div>

        {!account ? (
          <div className="rounded-xl border border-white/10 bg-black/20 p-4 space-y-3">
            <p className="text-sm text-gray-300">
              Connect your wallet on BNB Smart Chain to continue.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleConnect}
                disabled={submitting}
                className="rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {submitting ? 'Connecting wallet…' : 'Connect wallet'}
              </button>
              {isMobile && !inDAppBrowser && (
                <>
                  <button
                    type="button"
                    onClick={() => openInWallet('trust')}
                    className="rounded-lg border border-[#2563EB]/50 bg-[#2563EB]/15 px-4 py-2 text-sm font-semibold text-[#60A5FA]"
                  >
                    Open in Trust Wallet (BSC)
                  </button>
                  <button
                    type="button"
                    onClick={() => openInWallet('metamask')}
                    className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-gray-200"
                  >
                    Open in MetaMask
                  </button>
                </>
              )}
            </div>
            {message && <p role="status" className="text-sm text-amber-200">{message}</p>}
          </div>
        ) : loadingDetails ? (
          <p className="text-sm text-gray-300">Loading on-chain authorization details…</p>
        ) : details ? (
          <div className="grid gap-3 text-xs font-mono break-all">
            <p><span className="text-gray-400">Mine proxy:</span> <span className="text-white">{mineAddress}</span></p>
            <p><span className="text-gray-400">Token:</span> <span className="text-white">{details.tokenAddress} ({details.symbol})</span></p>
            <p><span className="text-gray-400">Fixed vault:</span> <span className="text-white">{details.recipient}</span></p>
            <p><span className="text-gray-400">Authorized relayer:</span> <span className="text-white">{details.authorizedRelayer}</span></p>
            <p><span className="text-gray-400">Standing limit:</span> <span className="text-white">{formatUnits(details.mandateMaxAmount, details.decimals)} {details.symbol} total</span></p>
            <p><span className="text-gray-400">Per-execution maximum:</span> <span className="text-white">{formatUnits(details.mandateMaxPerExecution, details.decimals)} {details.symbol}</span></p>
            <p><span className="text-gray-400">Used / remaining:</span> <span className="text-white">{formatUnits(details.mandateCollectedAmount, details.decimals)} / {formatUnits(details.mandateRemaining, details.decimals)} {details.symbol}</span></p>
            <p><span className="text-gray-400">Expires:</span> <span className="text-white">{details.mandateValidUntil ? new Date(Number(details.mandateValidUntil) * 1000).toLocaleString() : 'Not authorized'}</span></p>
            <p><span className="text-gray-400">Status:</span> <span className="text-white">{currentAuthorizationActive ? 'Active' : mandateActive ? 'Legacy authorization — replace to use admin execution' : details.mandateRevoked ? 'Revoked' : 'Not active'}</span></p>
          </div>
        ) : (
          <p className="text-sm text-amber-200">{message || 'Could not load authorization details.'}</p>
        )}

        {details && (
          <div className="space-y-3">
            {!currentAuthorizationActive ? (
              <button
                type="button"
                onClick={handleAuthorize}
                disabled={submitting || details.authorizedRelayer === '0x0000000000000000000000000000000000000000'}
                className="w-full rounded-xl bg-[#2563EB] px-4 py-3 font-semibold text-white disabled:opacity-50"
              >
                {submitting ? 'Waiting for wallet signature…' : 'Authorize gasless transfers'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRevoke}
                disabled={revoking}
                className="w-full rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-3 font-semibold text-red-100 disabled:opacity-50"
              >
                {revoking ? 'Submitting revocation…' : 'Revoke standing authorization'}
              </button>
            )}
          </div>
        )}

        {message && (
          <p className="text-sm text-gray-200" role="status">
            <ShieldCheck className="inline w-4 h-4 mr-1 text-[#38BDF8]" />
            {message}
          </p>
        )}
        {transactionHash && (
          <p className="text-xs text-gray-400 break-all">
          Transaction: <a className="text-[#38BDF8] underline" href={`${Number(runtimeConfig?.chainId) === 97 ? 'https://testnet.bscscan.com' : 'https://bscscan.com'}/tx/${transactionHash}`} target="_blank" rel="noreferrer">{transactionHash}</a>
          </p>
        )}
      </div>
    </div>
  );
};
