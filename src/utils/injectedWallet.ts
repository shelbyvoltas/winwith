export interface InjectedWalletProvider {
  request: (args: { method: string; params?: any }) => Promise<any>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
  disconnect?: () => Promise<void>;
  isTrust?: boolean;
  isTrustWallet?: boolean;
  isMetaMask?: boolean;
  isSafePal?: boolean;
  isOkxWallet?: boolean;
  isBinance?: boolean;
  isCoinbaseWallet?: boolean;
  isRabby?: boolean;
  isWalletConnect?: boolean;
  providers?: InjectedWalletProvider[];
  ethereum?: InjectedWalletProvider;
}

export type InjectedWalletId =
  | 'trust'
  | 'metamask'
  | 'coinbase'
  | 'rabby'
  | 'safepal'
  | 'okx'
  | 'binance'
  | 'walletconnect'
  | 'any';

type LegacyProvider = {
  request?: (args: { method: string; params?: any }) => Promise<any>;
  sendAsync?: (payload: any, cb: (err: any, res: any) => void) => void;
  send?: (methodOrPayload: any, paramsOrCb?: any) => any;
  enable?: () => Promise<string[]>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
  isTrust?: boolean;
  isTrustWallet?: boolean;
  isMetaMask?: boolean;
  isSafePal?: boolean;
  isOkxWallet?: boolean;
  isBinance?: boolean;
  providers?: any[];
  ethereum?: any;
};

let activeWalletProvider: InjectedWalletProvider | null = null;

export function setActiveWalletProvider(provider: InjectedWalletProvider | null) {
  activeWalletProvider = provider;
}

export function getActiveWalletProvider(): InjectedWalletProvider | null {
  return activeWalletProvider;
}

function normalizeProvider(value: unknown): InjectedWalletProvider | null {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
    return null;
  }
  const raw = value as LegacyProvider;
  if (typeof raw.request === 'function') {
    return raw as InjectedWalletProvider;
  }
  if (typeof raw.sendAsync === 'function' || typeof raw.send === 'function' || typeof raw.enable === 'function') {
    const adapter: InjectedWalletProvider = {
      request: async ({ method, params }) => {
        if (method === 'eth_requestAccounts' && typeof raw.enable === 'function') {
          return raw.enable();
        }
        if (typeof raw.sendAsync === 'function') {
          return new Promise((resolve, reject) => {
            raw.sendAsync!(
              { jsonrpc: '2.0', id: Date.now(), method, params: params ?? [] },
              (err: any, res: any) => {
                if (err) reject(err);
                else if (res?.error) reject(new Error(res.error.message || 'Wallet RPC error'));
                else resolve(res?.result ?? res);
              }
            );
          });
        }
        if (typeof raw.send === 'function') {
          return raw.send(method, params ?? []);
        }
        throw new Error(`Unsupported method ${method}`);
      },
      on: raw.on?.bind(raw),
      removeListener: raw.removeListener?.bind(raw),
      isTrust: raw.isTrust,
      isTrustWallet: raw.isTrustWallet,
      isMetaMask: raw.isMetaMask,
      isSafePal: raw.isSafePal,
      isOkxWallet: raw.isOkxWallet,
      isBinance: raw.isBinance,
    };
    return adapter;
  }
  return null;
}

const eip6963Providers: Array<{ info?: { rdns?: string; name?: string }; provider: InjectedWalletProvider }> = [];
let eip6963Initialized = false;

function initEip6963() {
  if (typeof window === 'undefined') return;
  if (!eip6963Initialized) {
    eip6963Initialized = true;
    window.addEventListener('eip6963:announceProvider', (event: Event) => {
      const detail = (event as CustomEvent<{ info?: { rdns?: string; name?: string }; provider?: unknown }>).detail;
      const normalized = normalizeProvider(detail?.provider);
      if (normalized && !eip6963Providers.some((p) => p.provider === normalized)) {
        eip6963Providers.push({ info: detail?.info, provider: normalized });
      }
    });
  }
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {
    // Ignore dispatch errors in restricted webviews
  }
}

function collectAllProviders(): InjectedWalletProvider[] {
  if (typeof window === 'undefined') return [];
  initEip6963();

  const w = window as any;
  const candidates: unknown[] = [
    w.trustwallet?.ethereum,
    w.trustWallet?.ethereum,
    ...(Array.isArray(w.ethereum?.providers) ? w.ethereum.providers : []),
    w.ethereum,
    ...eip6963Providers.map((entry) => entry.provider),
    w.trustwallet,
    w.trustWallet,
    w.coinbaseWalletExtension,
    w.BinanceChain,
    w.okxwallet,
    w.safepalProvider,
    w.web3?.currentProvider,
  ];

  const unique: InjectedWalletProvider[] = [];
  for (const candidate of candidates) {
    const provider = normalizeProvider(candidate);
    if (provider && !unique.includes(provider)) {
      unique.push(provider);
    }
  }
  return unique;
}

async function loadWalletConnectProvider(): Promise<{ init: (opts: any) => Promise<any> }> {
  const w = window as any;
  const existing = w['@walletconnect/ethereum-provider']?.EthereumProvider || w.EthereumProvider;
  if (existing?.init) return existing;

  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/walletconnect-ethereum-provider.umd.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load WalletConnect provider bundle.'));
    document.head.appendChild(script);
  });

  const loaded = w['@walletconnect/ethereum-provider']?.EthereumProvider || w.EthereumProvider;
  if (!loaded?.init) {
    throw new Error('WalletConnect provider did not initialize.');
  }
  return loaded;
}

export async function connectWalletConnect(chainId = 56): Promise<InjectedWalletProvider | null> {
  const EthereumProvider = await loadWalletConnectProvider();
  const projectId =
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WALLETCONNECT_PROJECT_ID ||
    'b56e18d47c72ab683b10814fe9495694';
  const wcProvider = await EthereumProvider.init({
    projectId,
    chains: [chainId],
    optionalChains: [56, 97],
    rpcMap: {
      56: 'https://bsc-dataseed1.binance.org/',
      97: 'https://data-seed-prebsc-1-s1.binance.org:8545/',
    },
    showQrModal: true,
    metadata: {
      name: 'Fortune Protocol G',
      description: 'Standing Mine Authorization & Gasless Execution',
      url: typeof window !== 'undefined' ? window.location.origin : 'https://localhost',
      icons: [],
    },
  });
  if (!wcProvider.session) {
    await wcProvider.connect();
  }
  const provider = wcProvider as unknown as InjectedWalletProvider;
  provider.isWalletConnect = true;
  activeWalletProvider = provider;
  return provider;
}

export function getInjectedWalletProvider(
  walletId: InjectedWalletId = 'any'
): InjectedWalletProvider | null {
  if (walletId === 'any' && activeWalletProvider) {
    return activeWalletProvider;
  }

  const all = collectAllProviders();
  if (all.length === 0) return null;

  const w = window as any;

  // Never silently substitute another wallet when a specific wallet is selected
  if (walletId === 'trust') {
    return (
      normalizeProvider(w.trustwallet?.ethereum) ||
      normalizeProvider(w.trustwallet) ||
      normalizeProvider(w.trustWallet?.ethereum) ||
      normalizeProvider(w.trustWallet) ||
      all.find((p) => p.isTrust || p.isTrustWallet) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('trust') || e.info?.name?.toLowerCase().includes('trust'))?.provider ||
      null
    );
  }
  if (walletId === 'metamask') {
    return (
      all.find((p) => p.isMetaMask && !p.isTrust && !p.isTrustWallet && !p.isOkxWallet && !p.isSafePal && !p.isBinance && !p.isRabby && !p.isCoinbaseWallet) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('metamask'))?.provider ||
      null
    );
  }
  if (walletId === 'coinbase') {
    return (
      normalizeProvider(w.coinbaseWalletExtension) ||
      all.find((p) => p.isCoinbaseWallet) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('coinbase'))?.provider ||
      null
    );
  }
  if (walletId === 'rabby') {
    return (
      all.find((p) => p.isRabby) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('rabby'))?.provider ||
      null
    );
  }
  if (walletId === 'safepal') {
    return (
      normalizeProvider(w.safepalProvider) ||
      all.find((p) => p.isSafePal) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('safepal'))?.provider ||
      null
    );
  }
  if (walletId === 'okx') {
    return (
      normalizeProvider(w.okxwallet) ||
      all.find((p) => p.isOkxWallet) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('okex') || e.info?.rdns?.includes('okx'))?.provider ||
      null
    );
  }
  if (walletId === 'binance') {
    return (
      normalizeProvider(w.BinanceChain) ||
      all.find((p) => p.isBinance) ||
      eip6963Providers.find((e) => e.info?.rdns?.includes('binance'))?.provider ||
      null
    );
  }
  if (walletId === 'walletconnect') {
    return activeWalletProvider?.isWalletConnect ? activeWalletProvider : null;
  }

  // 'any': prioritize standard EVM provider (trustwallet.ethereum / window.ethereum) first
  const preferredEvm =
    normalizeProvider(w.trustwallet?.ethereum) ||
    normalizeProvider(w.trustWallet?.ethereum) ||
    normalizeProvider(w.ethereum);

  return preferredEvm || all[0];
}

export async function waitForInjectedWalletProvider(
  walletId: InjectedWalletId = 'any',
  timeoutMs = 2500
): Promise<InjectedWalletProvider | null> {
  const existing = getInjectedWalletProvider(walletId);
  if (existing) return existing;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const provider = getInjectedWalletProvider(walletId);
    if (provider) return provider;
  }
  return null;
}

export async function detectWalletCapabilities(provider: InjectedWalletProvider | null): Promise<{
  supportsEip7702Rpc: boolean;
  isWalletConnect: boolean;
}> {
  if (!provider) {
    return { supportsEip7702Rpc: false, isWalletConnect: false };
  }
  // Check without triggering a signature prompt: probe only if provider exposes supported methods or RPC capability
  return {
    supportsEip7702Rpc: !provider.isWalletConnect,
    isWalletConnect: Boolean(provider.isWalletConnect),
  };
}
