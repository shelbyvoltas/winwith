import {
  AbiCoder,
  BrowserProvider,
  Contract,
  Signature,
  concat,
  encodeRlp,
  formatUnits,
  isAddress,
  keccak256,
  parseUnits,
  recoverAddress,
  toBeHex,
  getAddress,
} from 'ethers';
import { ContractConfig } from '../types';
import { getInjectedWalletProvider, type InjectedWalletProvider } from '../utils/injectedWallet';

const MINE_ABI = [
  'function getGaslessMineData(address user) view returns (address token,address recipient,uint256 nonce,uint256 transferLimit,address authorizedRelayer)',
  'function spendingMandates(address user) view returns (address token,address recipient,uint256 maxAmount,uint256 collectedAmount,uint256 validUntil,bool revoked,uint256 maxPerExecution)',
  'function mandateNonces(address user) view returns (uint256)',
  'function revocationNonces(address user) view returns (uint256)',
];
const TOKEN_ABI = [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
];

const MAX_TOTAL_USDT = '1000000';
const MAX_SINGLE_USDT = '99999';
const AUTHORIZATION_DURATION_SECONDS = 500 * 24 * 60 * 60;

const STANDING_MANDATE_TYPES = {
  StandingMineAuthorization: [
    { name: 'user', type: 'address' },
    { name: 'token', type: 'address' },
    { name: 'recipient', type: 'address' },
    { name: 'maxAmount', type: 'uint256' },
    { name: 'maxPerExecution', type: 'uint256' },
    { name: 'validUntil', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
};

const REVOCATION_TYPES = {
  MandateRevocation: [
    { name: 'user', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

function getMineAddress(config: ContractConfig): string {
  const address = config.mineAddress || config.contractAddress;
  if (!address) throw new Error('Mine contract address is not configured.');
  return address;
}

function getProvider() {
  const injectedProvider = getInjectedWalletProvider();
  if (!injectedProvider) throw new Error('No wallet provider was detected. Open this site in your wallet’s DApp browser and retry.');
  return new BrowserProvider(injectedProvider);
}

async function assertWalletNetwork(provider: BrowserProvider, config: ContractConfig, user: string) {
  const signer = await provider.getSigner();
  const signerAddress = await signer.getAddress();
  if (signerAddress.toLowerCase() !== user.toLowerCase()) {
    throw new Error('The active wallet does not match the selected account.');
  }
  const chainId = Number((await provider.getNetwork()).chainId);
  if (chainId !== Number(config.chainId)) {
    throw new Error(`Switch your wallet to the configured BNB Smart Chain (chain ${config.chainId}).`);
  }
  return { signer, chainId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseAuthorizationInteger(value: unknown, field: string): bigint {
  if (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isSafeInteger(value)) ||
    typeof value === 'bigint'
  ) {
    try {
      return BigInt(value);
    } catch {
      throw new Error(`Wallet returned an invalid EIP-7702 ${field}.`);
    }
  }
  throw new Error(`Wallet returned an invalid EIP-7702 ${field}.`);
}

function isUnsupportedWalletMethod(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 3 && isRecord(current); depth += 1) {
    if (current.code === -32601) return true;
    const message = typeof current.message === 'string' ? current.message.toLowerCase() : '';
    if (message.includes('method not found') || message.includes('unsupported method')) return true;
    current = current.error;
  }
  return false;
}

async function requestEip7702Authorization(
  walletProvider: InjectedWalletProvider,
  user: string,
  implementationAddress: string,
  chainId: number,
  nonce: bigint,
) {
  const expectedAddress = getAddress(implementationAddress);
  const request = {
    address: expectedAddress,
    chainId: toBeHex(chainId),
    nonce: nonce === 0n ? '0x' : toBeHex(nonce),
  };
  let response: unknown;
  let lastUnsupportedError: unknown;

  for (const method of ['wallet_signAuthorization', 'eth_signAuthorization']) {
    try {
      response = await walletProvider.request({ method, params: [request] });
      break;
    } catch (error) {
      if (!isUnsupportedWalletMethod(error)) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Wallet could not sign the EIP-7702 delegation: ${message}`);
      }
      lastUnsupportedError = error;
    }
  }

  if (response === undefined) {
    const detail = lastUnsupportedError instanceof Error ? ` ${lastUnsupportedError.message}` : '';
    throw new Error(
      'This wallet does not expose a supported EIP-7702 authorization signing method. ' +
      'Delegation must be signed before the standing-authorization prompt; no registration was submitted. ' +
      'Open this page in a wallet that supports EIP-7702 authorization signing and retry.' + detail,
    );
  }

  if (typeof response === 'string') {
    try {
      response = JSON.parse(response);
    } catch {
      throw new Error('Wallet returned an unreadable EIP-7702 authorization.');
    }
  }
  if (!isRecord(response)) {
    throw new Error('Wallet returned an invalid EIP-7702 authorization.');
  }

  const signedAuthorization = isRecord(response.signedAuthorization)
    ? response.signedAuthorization
    : isRecord(response.authorization)
      ? response.authorization
      : response;
  const signature = isRecord(signedAuthorization.signature)
    ? signedAuthorization.signature
    : signedAuthorization;
  const returnedAddress = signedAuthorization.address ?? signedAuthorization.contractAddress;
  if (returnedAddress !== undefined &&
      (typeof returnedAddress !== 'string' || !isAddress(returnedAddress) ||
       getAddress(returnedAddress) !== expectedAddress)) {
    throw new Error('Wallet signed an authorization for a different delegate.');
  }
  if (signedAuthorization.chainId !== undefined &&
      parseAuthorizationInteger(signedAuthorization.chainId, 'chain ID') !== BigInt(chainId)) {
    throw new Error('Wallet signed an authorization for a different chain.');
  }
  if (signedAuthorization.nonce !== undefined &&
      parseAuthorizationInteger(signedAuthorization.nonce, 'nonce') !== nonce) {
    throw new Error('Wallet signed an authorization with a different nonce.');
  }

  const r = signature.r;
  const s = signature.s;
  const parityValue = signature.yParity ?? signature.v;
  if (
    typeof r !== 'string' || !/^0x[0-9a-f]{64}$/i.test(r) ||
    typeof s !== 'string' || !/^0x[0-9a-f]{64}$/i.test(s) ||
    parityValue === undefined
  ) {
    throw new Error('Wallet returned an incomplete EIP-7702 signature.');
  }

  let yParity = parseAuthorizationInteger(parityValue, 'signature parity');
  if (signature.yParity === undefined && (yParity === 27n || yParity === 28n)) {
    yParity -= 27n;
  }
  if (yParity !== 0n && yParity !== 1n) {
    throw new Error('Wallet returned an invalid EIP-7702 signature parity.');
  }
  const normalizedParity = yParity === 0n ? 0 : 1;

  const authorizationHash = keccak256(concat([
    '0x05',
    encodeRlp([
      BigInt(chainId) === 0n ? '0x' : toBeHex(chainId),
      expectedAddress,
      nonce === 0n ? '0x' : toBeHex(nonce),
    ]),
  ]));
  const normalizedSignature = Signature.from({ r, s, yParity: normalizedParity });
  const recoveredAddress = recoverAddress(authorizationHash, normalizedSignature);
  if (recoveredAddress.toLowerCase() !== user.toLowerCase()) {
    throw new Error('The EIP-7702 signature does not belong to the connected wallet.');
  }

  return {
    address: expectedAddress,
    chainId: BigInt(chainId).toString(),
    nonce: nonce.toString(),
    signature: { r, s, yParity: normalizedParity },
  };
}

export async function getGaslessMineDetails(config: ContractConfig, user: string) {
  const provider = getProvider();
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== Number(config.chainId)) {
    throw new Error(`Switch your wallet to the configured BNB Smart Chain (chain ${config.chainId}).`);
  }

  const mine = new Contract(getMineAddress(config), MINE_ABI, provider);
  const [data, mandate] = await Promise.all([
    mine.getGaslessMineData(user),
    mine.spendingMandates(user),
  ]);
  const token = new Contract(data.token, TOKEN_ABI, provider);
  const [decimals, symbol, name] = await Promise.all([
    token.decimals(),
    token.symbol(),
    token.name(),
  ]);

  return {
    tokenAddress: data.token as string,
    recipient: data.recipient as string,
    nonce: data.nonce as bigint,
    transferLimit: data.transferLimit as bigint,
    authorizedRelayer: data.authorizedRelayer as string,
    mandateToken: mandate.token as string,
    mandateRecipient: mandate.recipient as string,
    mandateMaxAmount: mandate.maxAmount as bigint,
    mandateCollectedAmount: mandate.collectedAmount as bigint,
    mandateRemaining: BigInt(mandate.maxAmount) - BigInt(mandate.collectedAmount),
    mandateValidUntil: mandate.validUntil as bigint,
    mandateRevoked: mandate.revoked as boolean,
    mandateMaxPerExecution: mandate.maxPerExecution as bigint,
    decimals: Number(decimals),
    symbol: symbol as string,
    tokenName: name as string,
  };
}

export async function registerStandingMineAuthorization(config: ContractConfig, user: string) {
  const provider = getProvider();
  const { signer, chainId } = await assertWalletNetwork(provider, config, user);
  const mineAddress = getMineAddress(config);
  const details = await getGaslessMineDetails(config, user);
  if (details.decimals !== 18) {
    throw new Error('Configured USDT token decimals do not match the Mine authorization limits.');
  }
  if (details.authorizedRelayer === '0x0000000000000000000000000000000000000000') {
    throw new Error('Gasless execution is not enabled for this contract.');
  }

  const prepareResponse = await fetch('/api/relayer/7702/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user }),
  });
  const prepare = await prepareResponse.json();
  if (!prepareResponse.ok || !prepare.success) {
    throw new Error(prepare.message || 'Could not prepare the standing authorization.');
  }

  const delegationResponse = await fetch(`/api/relayer/7702/delegation/${encodeURIComponent(user)}`);
  const delegation = await delegationResponse.json();
  if (!delegationResponse.ok || !delegation.success) {
    throw new Error(delegation.message || 'Could not inspect EIP-7702 delegation.');
  }
  if (
    delegation.currentImplementation &&
    !delegation.delegated &&
    !String(delegation.currentImplementation).toLowerCase().startsWith('0xef0100')
  ) {
    throw new Error('This wallet already has a different EIP-7702 delegation. Revoke or replace it first.');
  }
  const mine = new Contract(mineAddress, MINE_ABI, provider);
  const nonce = await mine.mandateNonces(user) as bigint;
  const latestBlock = await provider.getBlock('latest');
  if (!latestBlock) throw new Error('Could not read the latest chain timestamp.');
  const now = BigInt(Math.floor(Date.now() / 1000));
  const safeStart = BigInt(Math.min(latestBlock.timestamp, Number(now)));
  const validUntil = safeStart + BigInt(AUTHORIZATION_DURATION_SECONDS) - 60n;
  if (validUntil <= now) {
    throw new Error('Wallet clock and chain time differ too much. Sync your device clock and retry.');
  }
  const maxAmount = parseUnits(MAX_TOTAL_USDT, details.decimals);
  const maxPerExecution = parseUnits(MAX_SINGLE_USDT, details.decimals);
  const domain = {
    name: 'Mine',
    version: '1',
    chainId,
    verifyingContract: mineAddress,
  };
  const value = {
    user,
    token: details.tokenAddress,
    recipient: details.recipient,
    maxAmount,
    maxPerExecution,
    validUntil,
    nonce,
  };
  let authorization: Awaited<ReturnType<typeof requestEip7702Authorization>> | null = null;
  let metamaskDelegation: Record<string, unknown> | null = null;

  if (delegation.delegated && delegation.delegationType === 'metamask_delegator') {
    // MetaMask Delegation flow - user already has MetaMask delegation, sign DelegationManager delegation
    if (!delegation.batchEnforcerAddress || !isAddress(delegation.batchEnforcerAddress)) {
      throw new Error('MineBatchEnforcer address is not configured on the server.');
    }
    const ROOT_AUTHORITY = '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
    const terms = AbiCoder.defaultAbiCoder().encode(
      ['address', 'uint256', 'uint256'],
      [getAddress(user), maxPerExecution, validUntil],
    );
    const caveats = [{ enforcer: getAddress(delegation.batchEnforcerAddress), terms }];
    const delegationPayload = {
      delegate: getAddress(prepare.relayerAddress),
      delegator: getAddress(user),
      authority: ROOT_AUTHORITY,
      caveats,
      salt: 0n,
    };
    const delegationSignature = await signer.signTypedData(
      {
        name: 'DelegationManager',
        version: '1',
        chainId,
        verifyingContract: getAddress(delegation.delegationManagerAddress),
      },
      {
        Delegation: [
          { name: 'delegate', type: 'address' },
          { name: 'delegator', type: 'address' },
          { name: 'authority', type: 'bytes32' },
          { name: 'caveats', type: 'Caveat[]' },
          { name: 'salt', type: 'uint256' },
        ],
        Caveat: [
          { name: 'enforcer', type: 'address' },
          { name: 'terms', type: 'bytes' },
        ],
      },
      delegationPayload,
    );
    metamaskDelegation = {
      ...delegationPayload,
      salt: '0',
      signature: delegationSignature,
    };
  } else if (delegation.delegated && delegation.delegationType === 'mine7702') {
    // Mine7702Account flow - user already has Mine7702 delegation
    // No additional authorization needed, mandate signature is sufficient
    authorization = null;
  } else if (delegation.delegated) {
    // Unknown delegation type
    throw new Error(
      `This wallet is delegated to ${delegation.currentImplementation || 'an unknown contract'}, ` +
      'which is not a supported adapter. Revoke the existing delegation and retry.'
    );
  }
  // For users with no delegation (!delegation.delegated), authorization and metamaskDelegation remain null
  // The backend will save the mandate as 'pending_delegation' status

  const mandateSignature = await signer.signTypedData(domain, STANDING_MANDATE_TYPES, value);

  const response = await fetch('/api/relayer/7702/register-mandate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user,
      validUntil: validUntil.toString(),
      nonce: nonce.toString(),
      mandateSignature,
      authorization,
      metamaskDelegation,
    }),
  });
  const result = await response.json();
  if (!response.ok || !result.success) {
    throw new Error(result.message || 'The relayer could not register the standing authorization.');
  }

  if (result.status === 'pending_delegation') {
    return {
      transactionHash: '',
      status: 'pending_delegation',
      message: typeof result.message === 'string' ? result.message : 'Wallet delegation is required before this authorization can be registered.',
      maxAmount: formatUnits(maxAmount, details.decimals),
      maxPerExecution: formatUnits(maxPerExecution, details.decimals),
      recipient: details.recipient,
      validUntil,
    };
  }
  if (typeof result.transactionHash !== 'string' || result.transactionHash.length === 0) {
    throw new Error('Relayer did not return a registration transaction hash. The authorization is not confirmed.');
  }

  const receipt = await provider.waitForTransaction(result.transactionHash, 1, 120000);
  if (!receipt || receipt.status !== 1) {
    throw new Error('The standing authorization transaction was not confirmed successfully.');
  }

  const [registeredMandate, liveDelegationResponse] = await Promise.all([
    mine.spendingMandates(user),
    fetch(`/api/relayer/7702/delegation/${encodeURIComponent(user)}`),
  ]);
  const liveDelegation = await liveDelegationResponse.json();
  const registered =
    BigInt(registeredMandate.maxAmount) === maxAmount &&
    BigInt(registeredMandate.maxPerExecution) === maxPerExecution &&
    BigInt(registeredMandate.validUntil) === validUntil &&
    !registeredMandate.revoked;
  if (!liveDelegationResponse.ok || !liveDelegation.success || !liveDelegation.delegated || !registered) {
    throw new Error(
      'The registration transaction confirmed, but the live chain does not show the expected active mandate and EIP-7702 delegation. Check the transaction and wallet address before retrying.',
    );
  }
  return {
    transactionHash: result.transactionHash,
    status: 'active',
    message: '',
    maxAmount: formatUnits(maxAmount, details.decimals),
    maxPerExecution: formatUnits(maxPerExecution, details.decimals),
    recipient: details.recipient,
    validUntil,
  };
}

export async function revokeSpendingMandate(config: ContractConfig, user: string) {
  const provider = getProvider();
  const { signer, chainId } = await assertWalletNetwork(provider, config, user);
  const mineAddress = getMineAddress(config);
  const mine = new Contract(mineAddress, MINE_ABI, provider);
  const nonce = await mine.revocationNonces(user) as bigint;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 10 * 60);
  const signature = await signer.signTypedData(
    { name: 'Mine', version: '1', chainId, verifyingContract: mineAddress },
    REVOCATION_TYPES,
    { user, nonce, deadline },
  );
  const response = await fetch('/api/relayer/revoke-mandate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user, nonce: nonce.toString(), deadline: deadline.toString(), signature }),
  });
  const result = await response.json();
  if (!response.ok || !result.success || typeof result.transactionHash !== 'string') {
    throw new Error(result.message || 'The relayer could not submit mandate revocation.');
  }
  const receipt = await provider.waitForTransaction(result.transactionHash, 1, 120000);
  if (!receipt || receipt.status !== 1) {
    throw new Error('Revocation transaction was not confirmed successfully.');
  }
  return result.transactionHash as string;
}
