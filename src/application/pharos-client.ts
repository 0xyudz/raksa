/**
 * RAKSA Pharos Client
 * 
 * Infrastructure adapter for Pharos Atlantic RPC connectivity.
 * 
 * Responsibilities:
 * - Chain configuration and verification
 * - RPC call marshalling
 * - Transaction submission
 * - Receipt retrieval
 * - RPC error normalization
 */

import { parseChainId } from '../chain-id.js';

export interface RpcError {
  code: number;
  message: string;
  data?: string;
}

export interface TransactionReceipt {
  transactionHash: string;
  blockNumber: number;
  blockHash: string;
  from: string;
  to: string | null;
  cumulativeGasUsed: number;
  gasUsed: number;
  contractAddress: string | null;
  logs: RpcLog[];
  logsBloom: string;
  status: 1 | 0;
  root?: string;
}

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: number;
  transactionHash: string;
  transactionIndex: number;
  blockHash: string;
  logIndex: number;
  removed: boolean;
}

export interface GasPriceInfo {
  baseFeePerGas: string;
  maxPriorityFeePerGas: string;
}

export type PharosClientError = 
  | { type: 'TRANSPORT_ERROR'; message: string; originalError: Error }
  | { type: 'RPC_ERROR'; code: number; message: string; data?: string }
  | { type: 'CHAIN_MISMATCH'; expectedChainId: number; actualChainId: number }
  | { type: 'INVALID_RESPONSE'; message: string };

/**
 * Pharos Client
 * 
 * Low-level RPC adapter for Pharos Atlantic Testnet.
 */
export class PharosClient {
  private readonly rpcUrl: string;
  private readonly expectedChainId: number;
  /**
   * R10: injectable transport, so the submission path can be exercised and
   * observed in tests without any request leaving the process. Production
   * callers omit it and get the platform `fetch`.
   */
  private readonly fetchImpl: typeof fetch;

  constructor(rpcUrl: string, expectedChainId: number, options: { fetchImpl?: typeof fetch } = {}) {
    if (!rpcUrl) throw new Error('RPC URL is required');
    if (expectedChainId <= 0) throw new Error('Chain ID must be positive');

    this.rpcUrl = rpcUrl;
    this.expectedChainId = expectedChainId;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  async verifyChain(): Promise<number> {
    try {
      const response = await this.call('eth_chainId', []);
      /*
       * R15.1: `parseInt(response, 16)` silently truncated a chain id above
       * 2^53 and turned a malformed response into `NaN`, which then compared
       * unequal and was reported as a CHAIN_MISMATCH with a fabricated
       * `actualChainId`. The shared chain-id parser is exact and fail-closed:
       * a value that is not a chain id is an INVALID_RESPONSE, and a value
       * that is one is compared by VALUE against the configured expectation.
       */
      const parsed = parseChainId(response);
      if (!parsed.ok) {
        throw {
          type: 'INVALID_RESPONSE',
          message: `eth_chainId did not return a usable chain id: ${parsed.reason}`,
        } as PharosClientError;
      }
      if (parsed.value !== BigInt(this.expectedChainId)) {
        throw {
          type: 'CHAIN_MISMATCH',
          expectedChainId: this.expectedChainId,
          actualChainId: Number(parsed.value),
        } as PharosClientError;
      }

      return Number(parsed.value);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async sendSponsoredTransaction(transaction: string): Promise<string> {
    if (!transaction.startsWith('0x')) {
      throw new Error('Transaction must be hex-encoded (0x prefix)');
    }

    try {
      const txHash = await this.call('eth_sendRawTransaction', [transaction]);
      
      if (typeof txHash !== 'string' || !txHash.startsWith('0x') || txHash.length !== 66) {
        throw {
          type: 'INVALID_RESPONSE',
          message: `Invalid transaction hash: ${txHash}`,
        } as PharosClientError;
      }
      
      return txHash;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getTransactionReceipt(txHash: string): Promise<TransactionReceipt | null> {
    if (!txHash.startsWith('0x') || txHash.length !== 66) {
      throw new Error('Invalid transaction hash format');
    }

    try {
      const response = await this.call('eth_getTransactionReceipt', [txHash]);
      
      if (response === null) {
        return null;
      }
      
      return response as TransactionReceipt;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getGasPrices(): Promise<GasPriceInfo> {
    try {
      const feeData = await this.call('eth_feeHistory', [1, 'latest', [25]]);
      
      const feeObj = feeData as Record<string, unknown>;
      if (!feeObj.baseFeePerGas) {
        throw {
          type: 'INVALID_RESPONSE',
          message: 'Invalid fee data structure',
        } as PharosClientError;
      }
      
      const baseFeeArray = feeObj.baseFeePerGas as string[];
      const baseFeePerGas = baseFeeArray[0];
      const maxPriorityFeePerGas = '0x3b9aca00';
      
      return {
        baseFeePerGas,
        maxPriorityFeePerGas,
      };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  /**
   * Report whether a sponsor address has deployed contract code.
   *
   * R7.8 FIX — this method previously discarded the `eth_getCode` result and
   * returned `true` whenever the RPC call merely *succeeded*. That made an EOA
   * (empty `0x`) indistinguishable from a deployed sponsor, so a typo'd or
   * unfunded address looked available. It also conflated three distinct
   * outcomes that callers must be able to tell apart:
   *
   *   - RPC failure            → throws a `PharosClientError` (never `false`)
   *   - deployed contract      → `true`
   *   - EOA / empty code       → `false`
   *   - malformed RPC response → throws `INVALID_RESPONSE`
   *
   * An RPC failure must never be reported as "sponsor unavailable", because a
   * transport error is not evidence about the sponsor at all. Callers that need
   * a non-throwing verdict should catch and classify the error.
   *
   * This is a *presence* check only. Deployed code does NOT establish that the
   * contract is the expected implementation, is funded, is unpaused, or will
   * pay anything. Use `sponsor-intelligence.ts` for policy-level questions.
   */
  async isSponsorAvailable(sponsorAddress: string): Promise<boolean> {
    if (!sponsorAddress.startsWith('0x') || sponsorAddress.length !== 42) {
      throw new Error('Invalid address format');
    }

    try {
      const code = await this.call('eth_getCode', [sponsorAddress, 'latest']);

      if (typeof code !== 'string' || !code.startsWith('0x')) {
        throw {
          type: 'INVALID_RESPONSE',
          message: `eth_getCode returned a non-hex result for ${sponsorAddress}`,
        } as PharosClientError;
      }

      // `0x` and `0x0` both mean "no code deployed" (EOA or empty account).
      const body = code.slice(2);
      if (body.length % 2 !== 0) {
        throw {
          type: 'INVALID_RESPONSE',
          message: `eth_getCode returned an odd-length hex result for ${sponsorAddress}`,
        } as PharosClientError;
      }

      return body.length > 0;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getTransactionCount(address: string): Promise<number> {
    if (!address.startsWith('0x') || address.length !== 42) {
      throw new Error('Invalid address format');
    }

    try {
      const count = await this.call('eth_getTransactionCount', [address, 'latest']);
      return parseInt(count as string, 16);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getLatestBlockNumber(): Promise<number> {
    try {
      const blockNumber = await this.call('eth_blockNumber', []);
      return parseInt(blockNumber as string, 16);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getBalance(address: string): Promise<bigint> {
    if (!address.startsWith('0x') || address.length !== 42) {
      throw new Error('Invalid address format');
    }

    try {
      const balance = await this.call('eth_getBalance', [address, 'latest']);
      return BigInt(balance as string);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getTransaction(txHash: string): Promise<{ from: string; to: string | null; value: string; gasPrice: string; gas: string } | null> {
    if (!txHash.startsWith('0x') || txHash.length !== 66) {
      throw new Error('Invalid transaction hash format');
    }

    try {
      const response = await this.call('eth_getTransaction', [txHash]);
      
      if (response === null) {
        return null;
      }
      
      return response as { from: string; to: string | null; value: string; gasPrice: string; gas: string };
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  async getCode(address: string): Promise<string> {
    if (!address.startsWith('0x') || address.length !== 42) {
      throw new Error('Invalid address format');
    }

    try {
      const code = await this.call('eth_getCode', [address, 'latest']);
      return code as string;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'type' in error) {
        throw error;
      }
      throw this.formatTransportError(error);
    }
  }

  private async call(method: string, params: unknown[]): Promise<unknown> {
    const payload = {
      jsonrpc: '2.0',
      method,
      params,
      id: this.generateRequestId(),
    };

    let response: Response;
    try {
      response = await this.fetchImpl(this.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw this.formatTransportError(error);
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch (error) {
      throw {
        type: 'INVALID_RESPONSE',
        message: 'Failed to parse RPC response as JSON',
      } as PharosClientError;
    }

    const resObj = responseBody as Record<string, unknown>;
    if ('error' in resObj) {
      const rpcError = resObj.error as RpcError;
      throw {
        type: 'RPC_ERROR',
        code: rpcError.code,
        message: rpcError.message,
        data: rpcError.data,
      } as PharosClientError;
    }

    if ('result' in resObj) {
      return resObj.result;
    }

    throw {
      type: 'INVALID_RESPONSE',
      message: 'RPC response missing result field',
    } as PharosClientError;
  }

  private formatTransportError(error: unknown): PharosClientError {
    if (error instanceof Error) {
      return {
        type: 'TRANSPORT_ERROR',
        message: error.message,
        originalError: error,
      };
    }

    return {
      type: 'TRANSPORT_ERROR',
      message: String(error),
      originalError: new Error(String(error)),
    };
  }

  private generateRequestId(): number {
    return Math.floor(Math.random() * 1_000_000_000);
  }
}

export function isPharosClientError(error: unknown): error is PharosClientError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    'message' in error
  );
}

export function formatPharosError(error: PharosClientError): string {
  switch (error.type) {
    case 'TRANSPORT_ERROR':
      return `Transport error: ${error.message}`;
    case 'RPC_ERROR':
      return `RPC error (code ${error.code}): ${error.message}`;
    case 'CHAIN_MISMATCH':
      return `Chain mismatch: expected ${error.expectedChainId}, got ${error.actualChainId}`;
    case 'INVALID_RESPONSE':
      return `Invalid RPC response: ${error.message}`;
  }
}
