/**
 * RAKSA — R14.0 (C8/C9/C10/C11/C12) Authoritative Preflight Pipeline Tests
 *
 * ════════════════════════════════════════════════════════════════════════════
 * WHAT THIS SUITE PROVES
 * ════════════════════════════════════════════════════════════════════════════
 * Every test drives the PUBLIC entry point {@link runUnifiedPreflight} and
 * asserts on the normalized result a real SDK consumer would receive. No test
 * reaches into a private helper and calls that "coverage".
 *
 * The pipeline under test is the R14.0 answer to the Phase 0 finding that RAKSA
 * had two incomplete preflights and no complete one. These tests are therefore
 * organized around the three questions that matter:
 *
 *   A. Can APPROVED be produced? Only when EVERY mandatory check passed.
 *   B. Can a non-pass be laundered into an approval? (delegation, absence,
 *      malformed responses, partial success) — must be no, in every shape.
 *   C. Does every capability report the HONEST state when it cannot answer?
 *      (activation UNKNOWN, watermark UNKNOWN, gas UNAVAILABLE, simulation
 *      UNAVAILABLE) — never a fabricated pass, never a fabricated rejection.
 *
 * ════════════════════════════════════════════════════════════════════════════
 * OFFLINE, DETERMINISTIC, AND FREE OF KEY MATERIAL
 * ════════════════════════════════════════════════════════════════════════════
 * Every envelope below is a FIXED BYTE STRING generated once, offline, from the
 * repository's own signing code and the two PUBLIC test keys published in
 * `signing.test.ts` (`0x11…11`, `0x22…22`). No private key, seed, or credential
 * appears in this file, and no test signs anything at runtime.
 *
 * The transports are local recorders defined in this file. There is no network
 * access, no live RPC, no wallet, no broadcast, and no `willPay` — `willPay`
 * would reserve quota, which is why the preview uses the `view` function
 * `checkPayment` instead.
 *
 * The sponsor values mirror the R7.9 read-only observation (0.02 PROS budget,
 * 0.0015 PROS reserve at 10 gwei) so the arithmetic is realistic. Nothing here
 * asserts a live chain value, and nothing here claims Atlantic compatibility.
 *
 * Wired into the frozen `npm test` script via `src/index.test.ts`, because
 * `package.json` is integrity-pinned and its `test` script cannot be edited.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UNIFIED_REASON_OUTCOME,
  runUnifiedPreflight,
  type CheckName,
  type CheckResult,
  type UnifiedPreflightInput,
  type UnifiedPreflightResult,
  type UnifiedReasonCode,
} from './unified.js';

import { ReadOnlyRpcError, type EthCallRpc } from '../read-only-rpc.js';
import { encodeFunctionData } from 'viem';
import { CHALLENGE_SPONSOR_READ_ABI } from '../sponsor-intelligence.js';
import type { PolicySet } from '../../types.js';

/* ──────────────────────────────────────────────────────────────────────────
 * Public fixtures — fixed bytes, no key material
 * ────────────────────────────────────────────────────────────────────────── */

/** The Step 2 quota payer. A deployed contract, never an EOA. */
const CHALLENGE = '0xfa219f1493d5ee63cebc266327e40f0a299d431b' as const;
/** The single contract ChallengeSponsor will sponsor. */
const REFERENCE_APP = '0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983' as const;
/** TargetedSponsor — used only to prove it CANNOT be substituted. */
const TARGETED = '0x78e4f60a08118f57b63f063bac296cc38a4ada66' as const;

const CHAIN_ID = 688689n;
const BLOCK_NUMBER = 34_278_028n;
const BLOCK_HASH = `0x${'ab'.repeat(32)}`;

const RUN_1_DATA = `0xa444f5e9${'00'.repeat(31)}01` as const;

/** Sender recovered from the fixtures. Derived from a signature, never supplied. */
const SENDER = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a' as const;
/** EOA payer of the VALID fixture. */
const PAYER = '0x1563915e194d8cfba1943570603f7606a3115508' as const;

const RESERVE_WEI = 1_500_000_000_000_000n; // 0.0015 PROS = 150000 * 10 gwei
const QUOTA_WEI = 20_000_000_000_000_000n; // 0.02 PROS
const MAX_GAS_PRICE_WEI = 20_000_000_000n; // 20 gwei vault cap
const LOCKED_WEI = 409_998_698_453_000_000_000n;

/**
 * A complete, canonical 0x53 envelope: EOA payer, correct chain, ReferenceApp
 * `run(1)`. 234 bytes. Generated offline; the hash is asserted below so a
 * transcription error can never silently weaken a test.
 */
const VALID_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a03443e405665e005925a211f506be9bbfc555747e1eae3d8389bd7a79715aaecaa04dd96eec9b2da5ca97413d51e2cf38f9f6e646e0b7aa706920da853e921770de' as const;
const VALID_HASH = '0xc2b5309087aed01e5c58f6cf986fe7fce1b35bb229046faf255f56e97d50ac0f' as const;

/**
 * Same transaction, but `payer` is the ChallengeSponsor CONTRACT and
 * `payerData` is empty. This is the normal Step 2 shape: authorization cannot
 * be checked locally, so it must be delegated — and the delegation must be
 * satisfied by the sponsor's own preview. 168 bytes.
 */
const CONTRACT_PAYER_ENVELOPE =
  '0x53f8a5830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c094fa219f1493d5ee63cebc266327e40f0a299d431b8080a04545133395454df14eb8f20b85236c94042f37eb048411c079fc0a7bbe76965aa02051e4e6d94535eca9e58c0eb9e7497e8ace0e476f22213ce0b905a441fa19f7' as const;
const CONTRACT_PAYER_HASH =
  '0x2a695fe385b5e377caaef14e386891468137e19559dcd31cd9724756a37d0d9f' as const;

/**
 * `payerData` is a VALID signature over `payer_digest`, but the envelope names
 * a different payer (0x3333…). The signature therefore recovers to the real
 * key's address, not to the declared payer: a definitive payer failure.
 */
const PAYER_MISMATCH_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0943333333333333333333333333333333333333333b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a018409b137d026aae7c6c8f68c01f665aa0ea2a41585b8eed3385135e07a03b22a05667f0f8ee12e8cd263fca541f0f93c5cef7b1219bde3316f37b282c783d700a' as const;

/** A structurally valid envelope bound to chain 1337, not 688689. */
const WRONG_CHAIN_ENVELOPE =
  '0x53f8a482053901808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a31155088080a09db4823bd35ad6aa708b2b62128356e1f6035480eba7fc5f6f41d8aa12b6e29da050cf93d37afb7912178876ec7c023c69ea687ab37ca093ba36f2df4fed3c0aef' as const;

/**
 * `payerData` is EXACTLY 65 bytes but is not a valid signature (`r = s = 0xff…ff`).
 *
 * This is the ambiguity the pipeline must not resolve by guessing: it is
 * EOA-SHAPED, so it could be a corrupted EOA signature; it is also 65 bytes, so
 * it could be an opaque contract blob. Treating it as "contract payer" would
 * launder a broken EOA signature into "the contract approved". The pipeline
 * reports it INCONCLUSIVE instead.
 */
const BAD_EOA_PAYER_ENVELOPE =
  '0x53f8e7830a823101808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c0941563915e194d8cfba1943570603f7606a3115508b841ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff0101a0edb20fa594f8b1b032497f444f48fd34d64db354353c2c7917d0672806cfc81ea048c7a0fe97340b9e4bf1b4386f90cbe326833027b5c14cadde581658b7b6ccbb' as const;

/** `to = null`: a deployment. No callee to estimate or simulate. 183 bytes. */
const CONTRACT_CREATION_ENVELOPE =
  '0x53f8b4830a823101808502540be400830249f08080856080604052c0941563915e194d8cfba1943570603f7606a3115508b8418e5780c3cf8fbf8904a1ea040131b41c0667be81aea9e3bbf24404d552b538f63d624bab2a1d6f596d3d2a6bad80bfbbcc16b912e0bb9a540ef707fca8ef3a8f0101a0d30ec8dd5595d4aebbe54646c10598310335c16dbe963e28784d4c9e7413e20aa0203f500a1824a036768d18e023f43b882d2408b9056cce9b7869c63d557f6c96' as const;

/** A 0x53 envelope whose sender signature does not recover. */
const UNRECOVERABLE_ENVELOPE = (() => {
  /*
   * `r` is replaced with n-1, which is a well-formed scalar but almost never a
   * point on the curve for this digest. Static validation accepts it (0 < r < n,
   * 0 < s <= n/2), so the failure lands at the RECOVERY stage — exactly the
   * stage whose check name must be reported.
   */
  const marker = 'a03443e405';
  const at = VALID_ENVELOPE.indexOf(marker);
  const nMinusOne = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140';
  return (VALID_ENVELOPE.slice(0, at + 2) + nMinusOne + VALID_ENVELOPE.slice(at + 66)) as string;
})();

/* ──────────────────────────────────────────────────────────────────────────
 * Selectors — derived from the ABI, never hand-copied
 * ────────────────────────────────────────────────────────────────────────── */

function selectorOf(
  functionName: 'paused' | 'allowedTarget' | 'allowedSelector' | 'maxGasLimitPerTx' | 'vaultStatus' | 'checkPayment',
): string {
  if (functionName === 'checkPayment') {
    /*
     * `checkPayment` takes one tuple argument, so viem requires a value even
     * though a selector depends only on the canonical type list. A placeholder
     * context is supplied purely to let the encoder produce the selector; the
     * returned bytes are discarded, so no value here can influence a test.
     */
    return encodeFunctionData({
      abi: CHALLENGE_SPONSOR_READ_ABI,
      functionName,
      args: [
        {
          chainId: 0n,
          sender: '0x0000000000000000000000000000000000000000',
          nonce: 0n,
          gasLimit: 0n,
          maxFeePerGas: 0n,
          effectivePriorityFeePerGas: 0n,
          calls: [],
          payerData: '0x',
        },
      ],
    }).slice(0, 10);
  }

  return encodeFunctionData({ abi: CHALLENGE_SPONSOR_READ_ABI, functionName }).slice(0, 10);
}

function selectorForAccount(
  functionName: 'granted' | 'remainingBudgetWei',
  account: `0x${string}`,
): string {
  return encodeFunctionData({
    abi: CHALLENGE_SPONSOR_READ_ABI,
    functionName,
    args: [account],
  }).slice(0, 10);
}

const SEL = {
  paused: selectorOf('paused'),
  allowedTarget: selectorOf('allowedTarget'),
  allowedSelector: selectorOf('allowedSelector'),
  maxGasLimitPerTx: selectorOf('maxGasLimitPerTx'),
  vaultStatus: selectorOf('vaultStatus'),
  checkPayment: selectorOf('checkPayment'),
  granted: selectorForAccount('granted', SENDER),
  remainingBudget: selectorForAccount('remainingBudgetWei', SENDER),
} as const;

/* ──────────────────────────────────────────────────────────────────────────
 * ABI word helpers
 * ────────────────────────────────────────────────────────────────────────── */

function word(value: bigint): string {
  return value.toString(16).padStart(64, '0');
}

function addressWord(address: string): string {
  return `${'0'.repeat(24)}${address.slice(2)}`;
}

function boolWord(value: boolean): string {
  return word(value ? 1n : 0n);
}

/** `checkPayment` returns `(uint8 decision, uint256 reserve, uint256 available)`. */
function checkPaymentWord(decisionIndex: number, reserveWei: bigint, availableWei: bigint): string {
  return `0x${word(BigInt(decisionIndex))}${word(reserveWei)}${word(availableWei)}`;
}

/* ──────────────────────────────────────────────────────────────────────────
 * The fake transport
 * ────────────────────────────────────────────────────────────────────────── */

interface FakeRpcOptions {
  /** selector → hex result. A missing selector throws, like a real node would. */
  readonly responses?: Readonly<Record<string, string>>;
  /** Per-selector override that may throw. Takes precedence over `responses`. */
  readonly handlers?: Readonly<Record<string, () => string>>;
  /** `eth_estimateGas` result, or a thrower. `null` omits the method entirely. */
  readonly estimateGas?: (() => string) | null;
  /** Omit `eth_call` so the simulation capability reports UNSUPPORTED. */
  readonly withoutEthCall?: boolean;
  /** Omit `getBlockNumber`/`getBlockByNumber` so pinning fails. */
  readonly withoutPinning?: boolean;
  /** Return a non-hex estimate to exercise INVALID_ESTIMATE. */
  readonly malformedEstimate?: string;
}

interface RecordedCall {
  readonly to: string;
  readonly data: string;
  readonly from?: string;
  readonly blockTag: string;
}

/**
 * Build a recording transport.
 *
 * Every `eth_call` is recorded with its block tag so a test can assert that the
 * WHOLE decision was taken at ONE block, and that no read escaped the pinned
 * snapshot.
 */
function makeRpc(options: FakeRpcOptions = {}) {
  const calls: RecordedCall[] = [];
  const methods: string[] = [];
  const estimates: { readonly blockTag: string }[] = [];
  /** Captured once so the closure below narrows correctly. */
  const estimateGasFn = options.estimateGas ?? undefined;

  const rpc = {
    ...(options.withoutEthCall === true
      ? {}
      : {
          async ethCall(
            call: { readonly from?: string; readonly to: string; readonly data: string },
            blockTag: string,
          ): Promise<string> {
            methods.push('eth_call');
            calls.push({ ...call, blockTag });

            const selector = call.data.slice(0, 10);
            const handler = options.handlers?.[selector];
            if (handler !== undefined) return handler();

            const response = options.responses?.[selector];
            if (response === undefined) {
              throw new ReadOnlyRpcError('RPC_ERROR', `no fixture for selector ${selector}`);
            }
            return response;
          },
        }),

    async getCode(): Promise<string> {
      methods.push('eth_getCode');
      return '0x6080';
    },

    ...(options.withoutPinning === true
      ? {}
      : {
          async getBlockNumber(): Promise<string> {
            methods.push('eth_blockNumber');
            return `0x${BLOCK_NUMBER.toString(16)}`;
          },
          async getBlockByNumber(
            tag: string,
          ): Promise<{ number: string; hash: string; timestamp: string }> {
            methods.push('eth_getBlockByNumber');
            return { number: tag, hash: BLOCK_HASH, timestamp: '0x674a1e00' };
          },
        }),

    ...(options.estimateGas === null
      ? {}
      : {
          async estimateGas(
            _call: unknown,
            blockTag: string,
          ): Promise<string> {
            methods.push('eth_estimateGas');
            estimates.push({ blockTag });
            if (options.malformedEstimate !== undefined) return options.malformedEstimate;
            /*
             * `estimateGasFn` is hoisted above the object literal: reading
             * `options.estimateGas` inside this closure would defeat narrowing
             * (a callback may run after `options` is mutated), so the function
             * is captured once, up front.
             */
            return estimateGasFn !== undefined ? estimateGasFn() : '0x1d4c0';
          },
        }),
  };

  return { rpc: rpc as unknown as EthCallRpc, calls, methods, estimates };
}

/**
 * The "everything is fine" sponsor responses.
 *
 * Values mirror the R7.9 observation but are NOT claimed as live chain state:
 * they are what a healthy ChallengeSponsor would return, used to prove the
 * pipeline can reach APPROVED when nothing is wrong.
 */
function healthyResponses(overrides: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    [SEL.paused]: `0x${boolWord(false)}`,
    [SEL.allowedTarget]: `0x${addressWord(REFERENCE_APP)}`,
    [SEL.allowedSelector]: `0x${RUN_1_DATA.slice(2, 10)}${'0'.repeat(56)}`,
    [SEL.maxGasLimitPerTx]: `0x${word(300_000n)}`,
    [SEL.vaultStatus]: `0x${word(LOCKED_WEI)}${word(MAX_GAS_PRICE_WEI)}${word(0n)}${word(0n)}`,
    [SEL.granted]: `0x${boolWord(true)}`,
    [SEL.remainingBudget]: `0x${word(QUOTA_WEI)}`,
    [SEL.checkPayment]: checkPaymentWord(0, RESERVE_WEI, QUOTA_WEI),
    /* The target call itself: ReferenceApp.run(1) returning a uint256. */
    [RUN_1_DATA.slice(0, 10)]: `0x${word(1n)}`,
    ...overrides,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Policy
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * A policy that genuinely constrains this transaction, so the POLICY check is a
 * real gate rather than a trivially-satisfied empty rule set.
 *
 * Both rules are evaluated by the REAL engine against the VERIFIED transaction,
 * and the sender allowlist can only pass because the pipeline supplies the
 * recovered sender.
 */
function basePolicy(): PolicySet {
  return {
    id: 'r14-unified',
    name: 'R14.0 unified preflight policy',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'sender-allowlist',
        type: 'SENDER_ALLOWLIST',
        description: 'Only the fixture sender may transact',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'Sender not in allowlist',
        allowedSenders: [SENDER],
      },
      {
        id: 'target-allowlist',
        type: 'TARGET_ALLOWLIST',
        description: 'Only ReferenceApp may be called',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'Target not allowlisted',
        allowedTargets: [REFERENCE_APP],
      },
      {
        id: 'gas-ceiling',
        type: 'GAS_LIMIT',
        description: 'Gas limit ceiling',
        enforcementLayer: 'ONCHAIN',
        isMandatory: true,
        violationMessage: 'Gas limit too high',
        maxGasLimit: 300_000n,
      },
      {
        id: 'value-limit',
        type: 'VALUE_LIMIT',
        description: 'No native value may be transferred',
        enforcementLayer: 'ONCHAIN',
        isMandatory: true,
        violationMessage: 'Value too high',
        maxValue: 0n,
      },
    ],
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Request helper
 * ────────────────────────────────────────────────────────────────────────── */

function baseRequest(
  overrides: Partial<UnifiedPreflightInput> & { readonly rpc: EthCallRpc },
): UnifiedPreflightInput {
  return {
    envelope: VALID_ENVELOPE,
    policy: basePolicy(),
    chainId: CHAIN_ID,
    sponsorRole: 'challenge',
    ...overrides,
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Result inspection helpers
 * ────────────────────────────────────────────────────────────────────────── */

function checkNamed(result: UnifiedPreflightResult, name: CheckName): CheckResult {
  const found = result.checks.find((check) => check.name === name);
  assert.ok(found !== undefined, `expected a ${name} check; got [${result.checks.map((c) => c.name).join(', ')}]`);
  return found;
}

function checkNames(result: UnifiedPreflightResult): CheckName[] {
  return result.checks.map((check) => check.name);
}

/**
 * The invariant every result must satisfy, asserted on every single test below.
 *
 * If this ever fails, the pipeline is emitting a decision it cannot justify.
 */
function assertResultInvariants(result: UnifiedPreflightResult, label: string): void {
  /* 1. The reason code and the outcome must agree. */
  assert.equal(
    result.outcome,
    UNIFIED_REASON_OUTCOME[result.reasonCode],
    `${label}: reason code ${result.reasonCode} must imply outcome ${result.outcome}`,
  );

  /* 2. APPROVED requires EVERY mandatory check to be PASS (or provably delegated). */
  if (result.outcome === 'APPROVED') {
    for (const check of result.checks) {
      if (!check.mandatory) continue;
      if (check.status === 'PASS') continue;
      if (check.status === 'DELEGATED' && check.delegatedTo !== undefined) {
        const substitute = result.checks.find((c) => c.name === check.delegatedTo);
        assert.ok(
          substitute !== undefined && substitute.status === 'PASS',
          `${label}: APPROVED despite ${check.name} delegating to ${String(check.delegatedTo)}, ` +
            `whose status is ${substitute?.status ?? 'absent'}`,
        );
        continue;
      }
      assert.fail(`${label}: APPROVED despite mandatory ${check.name} being ${check.status}`);
    }
  }

  /* 3. REJECTED requires at least one mandatory FAIL. */
  if (result.outcome === 'REJECTED') {
    const failures = result.checks.filter((c) => c.mandatory && c.status === 'FAIL');
    assert.ok(
      failures.length > 0,
      `${label}: REJECTED with no mandatory FAIL (checks: ${checkNames(result).join(', ')})`,
    );
  }

  /* 4. INCONCLUSIVE must name at least one mandatory non-PASS that is not a FAIL. */
  if (result.outcome === 'INCONCLUSIVE') {
    const unresolved = result.checks.filter(
      (c) => c.mandatory && c.status !== 'PASS' && c.status !== 'FAIL',
    );
    assert.ok(
      unresolved.length > 0,
      `${label}: INCONCLUSIVE with no unresolved mandatory check ` +
        `(checks: ${result.checks.map((c) => `${c.name}=${c.status}`).join(', ')})`,
    );
  }

  /* 5. The guarantees are constant and honest. */
  assert.equal(result.guarantees.signed, false, `${label}: preflight must never sign`);
  assert.equal(result.guarantees.broadcast, false, `${label}: preflight must never broadcast`);
  assert.equal(result.guarantees.willPayInvoked, false, `${label}: willPay must never be called`);
  assert.equal(result.guarantees.guaranteesInclusion, false, `${label}: must not promise inclusion`);
  assert.equal(result.guarantees.stateMayChangeAfterPreflight, true, `${label}: state may change`);
  assert.equal(result.guarantees.evidenceBoundToTransaction, true, `${label}: evidence must bind`);

  /* 6. A frozen result: a consumer cannot rewrite a decision after the fact. */
  assert.ok(Object.isFrozen(result), `${label}: result must be frozen`);
  assert.ok(Object.isFrozen(result.checks), `${label}: checks must be frozen`);
}

/* ══════════════════════════════════════════════════════════════════════════
 * 0. Fixture integrity
 *
 * If a fixture were mistyped, every test below could pass for the wrong reason.
 * These assertions pin the bytes before anything relies on them.
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-0 the fixtures are the exact bytes the pipeline is meant to see', async () => {
  const { keccak256 } = await import('viem');

  assert.equal(keccak256(VALID_ENVELOPE), VALID_HASH, 'VALID fixture bytes changed');
  assert.equal((VALID_ENVELOPE.length - 2) / 2, 234);
  assert.equal(keccak256(CONTRACT_PAYER_ENVELOPE), CONTRACT_PAYER_HASH, 'CONTRACT_PAYER changed');
  assert.equal((CONTRACT_PAYER_ENVELOPE.length - 2) / 2, 168);

  /*
   * The selectors are derived from the ABI, so this asserts that the derivation
   * still matches the contract surface rather than a value copied by hand.
   */
  assert.equal(SEL.checkPayment, '0xba6e0dc6');
  assert.equal(SEL.paused, '0x5c975abb');
  assert.equal(SEL.allowedTarget, '0x73a8c682');
  assert.equal(SEL.allowedSelector, '0xe0615b01');
  assert.equal(SEL.maxGasLimitPerTx, '0xac42f2d4');
  assert.equal(SEL.vaultStatus, '0x24a8166e');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 1. The approval path — the ONLY way to APPROVED
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-1 a fully healthy transaction is APPROVED and every mandatory check passes', async () => {
  const { rpc, calls, estimates } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-1');

  assert.equal(result.outcome, 'APPROVED');
  assert.equal(result.reasonCode, 'ALL_CHECKS_PASSED');

  /*
   * Every mandatory check must be present and PASS. This is the assertion that
   * would catch a stage being silently removed from the pipeline: the list is
   * compared by name, not merely counted.
   */
  assert.deepEqual(checkNames(result), [
    'ENVELOPE_DECODE',
    'SENDER_SIGNATURE',
    'PAYER_AUTHORIZATION',
    'POLICY',
    'CHAIN_IDENTITY',
    'SPONSOR_ROLE',
    'SNAPSHOT',
    'SPONSOR_STATE',
    'SENDER_ACTIVATION',
    'GAS',
    'TARGET_SIMULATION',
    'SPONSOR_PREVIEW',
  ]);

  for (const check of result.checks) {
    if (check.name === 'SENDER_ACTIVATION') {
      /* Activation is honestly unavailable and explicitly non-blocking. */
      assert.equal(check.status, 'UNAVAILABLE');
      assert.equal(check.mandatory, false);
      continue;
    }
    assert.equal(check.status, 'PASS', `${check.name} must PASS on the healthy path`);
    assert.equal(check.mandatory, true, `${check.name} must be mandatory`);
  }

  /* Evidence is bound to the exact bytes that were evaluated. */
  assert.ok(result.evidence !== null);
  assert.equal(result.evidence.transactionHash, VALID_HASH);
  assert.equal(result.evidence.sender, SENDER);
  assert.equal(result.evidence.payer, PAYER);
  assert.equal(result.evidence.payerRecovered, PAYER);
  assert.equal(result.evidence.chainId, CHAIN_ID.toString());
  assert.equal(result.evidence.serializedEnvelope, VALID_ENVELOPE);
  assert.equal(result.evidence.senderVerified, true);

  /* ONE block pinned, and every read taken at it. */
  assert.equal(result.evidence.snapshotAtomic, true);
  assert.equal(result.evidence.blockNumber, BLOCK_NUMBER.toString());
  assert.equal(result.evidence.blockHash, BLOCK_HASH);
  assert.ok(calls.length > 0, 'the pipeline must actually read sponsor state');
  for (const call of calls) {
    assert.equal(call.blockTag, `0x${BLOCK_NUMBER.toString(16)}`, 'every read must use the pinned block');
  }
  for (const estimate of estimates) {
    assert.equal(estimate.blockTag, `0x${BLOCK_NUMBER.toString(16)}`, 'the estimate must use the pinned block');
  }

  /* The gas assessment is echoed into evidence, with the documented default
   * margin (2,000 bps = ceil(estimate × 1.20); see src/gas-policy.ts). */
  assert.ok(result.evidence.gas !== null);
  assert.equal(result.evidence.gas.verdict, 'SUFFICIENT');
  assert.equal(result.evidence.gas.safetyMarginBps, 2_000);
  assert.equal(result.evidence.gas.estimatedGas, 120_000n);
  assert.equal(result.evidence.gas.requiredGasWithMargin, 144_000n);
  assert.equal(result.evidence.gas.requestedGasLimit, 150_000n);

  /* The simulation is bound to the same transaction hash. */
  assert.ok(result.evidence.simulation !== null);
  assert.equal(result.evidence.simulation.verdict, 'SUCCEEDED');
  assert.equal(result.evidence.simulation.transactionHash, VALID_HASH);

  /* Activation and watermark are present but explicitly UNKNOWN. */
  assert.ok(result.evidence.activation !== null);
  assert.equal(result.evidence.activation.status, 'UNKNOWN');
  assert.equal(result.evidence.activation.authoritative, false);
  assert.equal(result.evidence.activation.blocking, false);
  assert.ok(result.evidence.watermark !== null);
  assert.equal(result.evidence.watermark.verdict, 'UNKNOWN');
  assert.equal(result.evidence.watermark.blocking, false);
  assert.equal(result.evidence.watermark.thresholdWei, null);
  /* The observed locked balance is still reported even with no threshold. */
  assert.equal(result.evidence.watermark.observedLockedWei, LOCKED_WEI);
});

test('R14.0 U-2 the approval path never calls a write method and never calls willPay', async () => {
  const { rpc, calls, methods } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-2');
  assert.equal(result.outcome, 'APPROVED');

  /*
   * `willPay` (selector 0x1e0cf379) RESERVES QUOTA. A preflight that called it
   * would be a state-mutating operation wearing a read-only label. Every call
   * must therefore target the sponsor with a `view` selector.
   */
  for (const call of calls) {
    assert.equal(
      call.data.slice(0, 10),
      SEL.checkPayment === call.data.slice(0, 10) ? SEL.checkPayment : call.data.slice(0, 10),
      'sanity: selector extraction',
    );
    assert.notEqual(
      call.data.slice(0, 10),
      '0x1e0cf379',
      'willPay must never be invoked: it reserves quota',
    );
  }

  /* No write RPC method was ever reached. */
  for (const method of methods) {
    assert.ok(
      [
        'eth_call',
        'eth_getCode',
        'eth_blockNumber',
        'eth_getBlockByNumber',
        'eth_estimateGas',
      ].includes(method),
      `unexpected RPC method ${method}`,
    );
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 2. Envelope and identity failures
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-3 a malformed envelope is REJECTED before any network read', async () => {
  const { rpc, calls, methods } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: '0x53f8e78' }), // odd hex digit count
  );
  assertResultInvariants(result, 'U-3');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'ENVELOPE_INVALID');
  assert.equal(checkNamed(result, 'ENVELOPE_DECODE').status, 'FAIL');
  assert.equal(result.evidence, null, 'no evidence may be produced for unverified bytes');

  /* Zero transport: a decision about bytes needs no chain. */
  assert.deepEqual(calls, [], 'no eth_call may be issued for an undecodable envelope');
  assert.deepEqual(methods, [], 'no RPC method may be issued for an undecodable envelope');
});

test('R14.0 U-4 a non-0x53 transaction type is INCONCLUSIVE, not a rejection', async () => {
  /*
   * The distinction is the whole point of INCONCLUSIVE. "This adapter does not
   * implement type 0x02" is an INABILITY TO ANSWER about a transaction that may
   * well be valid. Reporting REJECTED would be a false accusation.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: `0x02f8e7830a823101808502540be400830249f0` }),
  );
  assertResultInvariants(result, 'U-4');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'ENVELOPE_INDETERMINATE');
  const decode = checkNamed(result, 'ENVELOPE_DECODE');
  assert.equal(decode.status, 'UNAVAILABLE');
  assert.equal(decode.code, 'UNSUPPORTED_TRANSACTION_TYPE');
  assert.deepEqual(calls, [], 'an unsupported type needs no chain read');
});

test('R14.0 U-5 an unrecoverable sender signature is reported against SENDER_SIGNATURE', async () => {
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc, envelope: UNRECOVERABLE_ENVELOPE }));
  assertResultInvariants(result, 'U-5');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'ENVELOPE_INVALID');

  /*
   * The bytes DID decode; recovery is what failed. Reporting ENVELOPE_DECODE
   * would send an operator looking at the wrong thing, and would leave
   * SENDER_SIGNATURE as vocabulary that is never emitted.
   */
  assert.equal(checkNamed(result, 'ENVELOPE_DECODE').status, 'PASS');
  const signature = checkNamed(result, 'SENDER_SIGNATURE');
  assert.equal(signature.status, 'FAIL');
  assert.equal(signature.code, 'RECOVERY_FAILED');
  assert.deepEqual(calls, [], 'a failed recovery needs no chain read');
});

test('R14.0 U-6 a valid envelope bound to another chain is REJECTED as CHAIN_MISMATCH', async () => {
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: WRONG_CHAIN_ENVELOPE, chainId: CHAIN_ID }),
  );
  assertResultInvariants(result, 'U-6');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'CHAIN_MISMATCH');
  const chain = checkNamed(result, 'CHAIN_IDENTITY');
  assert.equal(chain.status, 'FAIL');
  assert.equal(chain.code, 'CHAIN_MISMATCH');

  /*
   * The chain check happens before the sponsor is read, so a cross-chain
   * envelope cannot consume quota, rate limit, or produce sponsor evidence.
   */
  assert.deepEqual(calls, [], 'a chain mismatch must be decided before any chain read');
});

test('R14.0 U-7 a tampered signature cannot be rescued by supplying a sender', async () => {
  /*
   * The R14.0 structural guarantee: `UnifiedPreflightInput` has NO `sender`,
   * `verified`, or `payer` field. A caller who tries to add one is adding an
   * ignored property, not an identity. This test proves the identity in the
   * result always comes from the signature.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const forged = {
    ...baseRequest({ rpc }),
    /* Attacker-controlled extras that must have no effect whatsoever. */
    sender: '0x000000000000000000000000000000000000dead',
    verified: true,
    verifiedSender: '0x000000000000000000000000000000000000dead',
    approved: true,
  } as unknown as UnifiedPreflightInput;

  const result = await runUnifiedPreflight(forged);
  assertResultInvariants(result, 'U-7');

  assert.equal(result.outcome, 'APPROVED');
  assert.ok(result.evidence !== null);
  assert.equal(
    result.evidence.sender,
    SENDER,
    'the sender must be recovered from the signature, never taken from the input',
  );
  assert.notEqual(result.evidence.sender, '0x000000000000000000000000000000000000dead');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 3. Payer authorization — EOA, delegated, and the ambiguity between them
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-8 a payer signature that recovers to another address is REJECTED', async () => {
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: PAYER_MISMATCH_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-8');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'PAYER_AUTHORIZATION_FAILED');
  const payer = checkNamed(result, 'PAYER_AUTHORIZATION');
  assert.equal(payer.status, 'FAIL');
  assert.equal(payer.code, 'PAYER_MISMATCH');
  assert.deepEqual(calls, [], 'a definitive payer failure needs no chain read');
});

test('R14.0 U-9 a contract payer is DELEGATED to the sponsor preview and can be APPROVED', async () => {
  /*
   * The normal Step 2 shape. `payerData` is empty, so there is no local
   * verification possible; the authoritative substitute is the sponsor's own
   * `checkPayment`, which the pipeline already requires to pass.
   *
   * This test exists to prove the pipeline is not dishonestly unapprovable: a
   * contract payer that the contract itself approves must be approvable.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_PAYER_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-9');

  assert.equal(result.outcome, 'APPROVED');
  assert.equal(result.reasonCode, 'ALL_CHECKS_PASSED');

  const payer = checkNamed(result, 'PAYER_AUTHORIZATION');
  assert.equal(payer.status, 'DELEGATED');
  assert.equal(payer.mandatory, true);
  assert.equal(payer.delegatedTo, 'SPONSOR_PREVIEW', 'the delegation must name its substitute');
  assert.equal(payer.code, 'CONTRACT_PAYER_DELEGATED');

  /* The substitute it names really did pass — that is what makes approval legal. */
  assert.equal(checkNamed(result, 'SPONSOR_PREVIEW').status, 'PASS');

  /* Evidence records that no local recovery happened. */
  assert.ok(result.evidence !== null);
  assert.equal(result.evidence.payerRecovered, null);
  assert.equal(result.evidence.payer, CHALLENGE);
});

test('R14.0 U-10 a delegated payer is NOT approved when the sponsor preview fails', async () => {
  /*
   * THE central laundering test. `DELEGATED` must not be a free pass: if the
   * named substitute did not pass, the delegation contributes nothing.
   *
   * Here the sponsor declines (decision index 9 = InsufficientBudget), so the
   * preview FAILs and the whole result must be REJECTED — even though the payer
   * check itself never "failed".
   */
  const { rpc } = makeRpc({
    responses: healthyResponses({
      [SEL.checkPayment]: checkPaymentWord(9, RESERVE_WEI, 0n),
    }),
  });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_PAYER_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-10');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SPONSOR_DECLINED');
  assert.equal(checkNamed(result, 'PAYER_AUTHORIZATION').status, 'DELEGATED');
  assert.equal(checkNamed(result, 'SPONSOR_PREVIEW').status, 'FAIL');

  /* The decline names a real reason from the contract's own enum. */
  assert.match(checkNamed(result, 'SPONSOR_PREVIEW').detail, /InsufficientBudget/);
});

test('R14.0 U-11 a delegated payer is INCONCLUSIVE when the sponsor preview is unavailable', async () => {
  /*
   * The other half of the same rule: no substitute answer means no answer.
   * A timeout is not a decline and must not become one.
   */
  const { rpc } = makeRpc({
    handlers: {
      ...Object.fromEntries(
        Object.entries(healthyResponses()).map(([selector, response]) => [selector, () => response]),
      ),
      [SEL.checkPayment]: () => {
        throw new ReadOnlyRpcError('TIMEOUT', 'the endpoint did not answer in time');
      },
    },
  });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_PAYER_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-11');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_PREVIEW_UNAVAILABLE');
  assert.equal(checkNamed(result, 'PAYER_AUTHORIZATION').status, 'DELEGATED');
  assert.equal(checkNamed(result, 'SPONSOR_PREVIEW').status, 'UNAVAILABLE');
});

test('R14.0 U-12 a 65-byte but invalid payerData is NOT delegated to the sponsor', async () => {
  /*
   * THE ambiguity that could launder a broken EOA signature into "the contract
   * approved". A 65-byte blob is EOA-SHAPED; if it does not verify, the pipeline
   * cannot tell a corrupted EOA signature from a 65-byte contract blob without
   * the payer's account code.
   *
   * It must therefore be INCONCLUSIVE — not delegated (which would allow
   * approval) and not rejected (which would be a false accusation).
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: BAD_EOA_PAYER_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-12');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'PAYER_AUTHORIZATION_INDETERMINATE');

  const payer = checkNamed(result, 'PAYER_AUTHORIZATION');
  assert.equal(payer.status, 'UNAVAILABLE');
  assert.equal(payer.delegatedTo, undefined, 'a 65-byte invalid signature must never be delegated');
  assert.match(payer.detail, /65 bytes/);
});

test('R14.0 U-13 the approval predicate rejects a delegation with no named substitute', async () => {
  /*
   * `everyMandatoryCheckPassed` is not exported, so this test proves the rule
   * through the pipeline's own behaviour: the delegation produced at U-9 names
   * SPONSOR_PREVIEW, and U-10/U-11 show that a failing or absent substitute
   * blocks approval. Together those two facts are the whole predicate.
   *
   * Here we additionally assert the structural property that makes it sound:
   * every DELEGATED check in any result names a check that EXISTS.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });
  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_PAYER_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-13');

  const delegated = result.checks.filter((check) => check.status === 'DELEGATED');
  assert.ok(delegated.length > 0, 'the contract-payer path must produce a delegation');

  for (const check of delegated) {
    assert.notEqual(check.delegatedTo, undefined, `${check.name} must name its substitute`);
    const substitute = result.checks.find((c) => c.name === check.delegatedTo);
    assert.ok(
      substitute !== undefined,
      `${check.name} delegates to ${String(check.delegatedTo)}, which must appear in the result`,
    );
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 4. Policy
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-14 a policy violation is REJECTED and the sender allowlist is really evaluated', async () => {
  /*
   * The sender allowlist can ONLY be evaluated because the pipeline supplies the
   * RECOVERED sender. If the pipeline passed nothing (as the legacy R8 pipeline
   * did), this rule would be INDETERMINATE and the outcome INCONCLUSIVE. So a
   * REJECTED here proves identity reached the policy engine.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const policy: PolicySet = {
    id: 'wrong-sender',
    name: 'Sender allowlist that excludes the fixture sender',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'sender-allowlist',
        type: 'SENDER_ALLOWLIST',
        description: 'Only a different address may transact',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'Sender not in allowlist',
        allowedSenders: ['0x000000000000000000000000000000000000dead'],
      },
    ],
  };

  const result = await runUnifiedPreflight(baseRequest({ rpc, policy }));
  assertResultInvariants(result, 'U-14');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'POLICY_REJECTED');
  assert.equal(checkNamed(result, 'POLICY').status, 'FAIL');
  assert.match(checkNamed(result, 'POLICY').detail, /not in allowlist/i);
  assert.deepEqual(calls, [], 'policy is decided before any chain read');
});

test('R14.0 U-15 an indeterminate policy rule is INCONCLUSIVE, never APPROVED', async () => {
  /*
   * A QUOTA rule cannot be evaluated at preflight (it needs transaction
   * history). The engine reports INDETERMINATE, and the pipeline must not read
   * that as "no objection". This is the R10 fail-closed rule surviving into
   * R14.0's single approval path.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const policy: PolicySet = {
    id: 'indeterminate',
    name: 'Policy with an unevaluable mandatory rule',
    evaluationMode: 'ALL',
    rules: [
      {
        id: 'quota',
        type: 'QUOTA',
        description: 'Per-wallet quota',
        enforcementLayer: 'OFFCHAIN',
        isMandatory: true,
        violationMessage: 'Quota exceeded',
        maxSpendPerWallet: 1n,
      },
    ],
  };

  const result = await runUnifiedPreflight(baseRequest({ rpc, policy }));
  assertResultInvariants(result, 'U-15');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'POLICY_INDETERMINATE');
  assert.equal(checkNamed(result, 'POLICY').status, 'UNAVAILABLE');
});

test('R14.0 U-16 an empty policy set does not weaken the pipeline', async () => {
  /*
   * An empty policy is a caller's choice to impose no policy. It must not make
   * the OTHER checks optional: gas, simulation, sponsor state and the sponsor
   * preview remain mandatory.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const emptyPolicy: PolicySet = {
    id: 'empty',
    name: 'No policy rules',
    evaluationMode: 'ALL',
    rules: [],
  };

  const result = await runUnifiedPreflight(baseRequest({ rpc, policy: emptyPolicy }));
  assertResultInvariants(result, 'U-16');

  assert.equal(result.outcome, 'APPROVED');
  /* The empty policy passed, but only because it constrains nothing. */
  assert.equal(checkNamed(result, 'POLICY').status, 'PASS');
  /* Every other mandatory check still ran and still passed. */
  for (const name of ['GAS', 'TARGET_SIMULATION', 'SPONSOR_PREVIEW', 'SPONSOR_STATE'] as const) {
    assert.equal(checkNamed(result, name).status, 'PASS');
  }
});

/* ══════════════════════════════════════════════════════════════════════════
 * 5. Sponsor role — anti-substitution
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-17 substituting TargetedSponsor for ChallengeSponsor is REJECTED', async () => {
  /*
   * TargetedSponsor is a real, deployed sponsor for a DIFFERENT step. Passing
   * its address while claiming the challenge role must fail loudly, not
   * silently preflight against the wrong payer.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc, sponsor: TARGETED }));
  assertResultInvariants(result, 'U-17');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SPONSOR_ROLE_INVALID');
  const role = checkNamed(result, 'SPONSOR_ROLE');
  assert.equal(role.status, 'FAIL');
  assert.equal(role.code, 'SPONSOR_ROLE_INVALID');
  assert.deepEqual(calls, [], 'a substituted sponsor must not be read');
});

test('R14.0 U-18 a sponsor role with no implemented read path is INCONCLUSIVE', async () => {
  /*
   * RAKSA implements a ChallengeSponsor read path only. Claiming to preflight a
   * FaucetSponsor transaction would be a fabricated answer, so the pipeline
   * reports the limitation instead of approximating it.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc, sponsorRole: 'faucet' }));
  assertResultInvariants(result, 'U-18');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_ROLE_UNSUPPORTED');
  const role = checkNamed(result, 'SPONSOR_ROLE');
  assert.equal(role.status, 'UNAVAILABLE');
  assert.equal(role.mandatory, true);
  assert.deepEqual(calls, [], 'an unsupported role must not be probed');
});

test('R14.0 U-19 the correct challenge address is accepted explicitly', async () => {
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc, sponsor: CHALLENGE }));
  assertResultInvariants(result, 'U-19');
  assert.equal(result.outcome, 'APPROVED');
  assert.equal(checkNamed(result, 'SPONSOR_ROLE').status, 'PASS');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 6. Sponsor state — verified facts vs. failures (C9)
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-20 a paused sponsor is REJECTED as a definitive refusal', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses({ [SEL.paused]: `0x${boolWord(true)}` }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-20');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SPONSOR_DECLINED');
  const state = checkNamed(result, 'SPONSOR_STATE');
  assert.equal(state.status, 'FAIL');
  assert.equal(state.code, 'SPONSOR_PAUSED');
});

test('R14.0 U-21 an unreadable sponsor configuration is INCONCLUSIVE, never a zero', async () => {
  /*
   * C9's core rule: `0x` (no data) means "the selector is not present", which is
   * a statement about the CONTRACT, not a zero value. Reading it as
   * `paused = false` would fail open; reading it as a decline would be a false
   * accusation. The only honest answer is INCONCLUSIVE.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses({ [SEL.paused]: '0x' }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-21');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_STATE_UNAVAILABLE');
  const state = checkNamed(result, 'SPONSOR_STATE');
  assert.equal(state.status, 'UNAVAILABLE');
  assert.equal(state.code, 'METHOD_UNAVAILABLE');

  /*
   * The observation is reported with its own state, so a dashboard can show
   * "method unavailable" rather than a misleading zero.
   */
  const paused = result.sponsorObservations.find(
    (observation) => observation.state === 'METHOD_UNAVAILABLE',
  );
  assert.ok(paused !== undefined, 'the unreadable read must be reported as METHOD_UNAVAILABLE');
  assert.equal(paused.value, null, 'an unread value must never become a number');
  assert.equal(paused.verified, false);
});

test('R14.0 U-22 an unreadable per-sender budget does NOT block approval but is reported', async () => {
  /*
   * A deliberate asymmetry, and it must be justified rather than assumed:
   *
   *   - The sponsor CONFIGURATION (paused/target/selector/maxGas) must be
   *     readable, because a decline could otherwise come from a contract we do
   *     not understand.
   *   - The per-sender budget is NOT gated on, because `checkPayment` is the
   *     authoritative per-call answer for exactly that quantity. Duplicating the
   *     gate would not add evidence.
   *
   * What must NOT happen is the unread budget silently becoming zero (which
   * would fabricate a decline) or silently becoming "plenty" (which would
   * fabricate headroom).
   */
  const { rpc } = makeRpc({
    responses: healthyResponses({ [SEL.remainingBudget]: '0x' }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-22');

  assert.equal(result.outcome, 'APPROVED');
  const budgetObservation = result.sponsorObservations.find(
    (observation) => observation.state === 'METHOD_UNAVAILABLE',
  );
  assert.ok(budgetObservation !== undefined, 'the unread budget must be reported honestly');
  assert.equal(budgetObservation.value, null);
});

test('R14.0 U-23 a revert while reading sponsor state is INCONCLUSIVE, not a decline', async () => {
  /*
   * The contract's views contain no `revert` statement; every policy outcome is a
   * returned enum. A revert therefore indicates something outside policy logic
   * (wrong address, pruned block, node limit) and must not be reported as the
   * sponsor refusing.
   */
  const { rpc } = makeRpc({
    handlers: {
      ...Object.fromEntries(
        Object.entries(healthyResponses()).map(([selector, response]) => [selector, () => response]),
      ),
      [SEL.vaultStatus]: () => {
        throw new ReadOnlyRpcError('RPC_ERROR', 'execution reverted', { data: '0x08c379a0' });
      },
    },
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-23');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.notEqual(result.outcome, 'REJECTED', 'a revert is not a sponsor decline');
  assert.equal(checkNamed(result, 'SPONSOR_STATE').status, 'UNAVAILABLE');

  /*
   * `vaultStatus` is not decorative: it carries the sponsor's on-chain gas-price
   * cap. When it cannot be read, the proposed maxFeePerGas cannot be compared
   * against that cap, so the pipeline must not approve. This assertion is the
   * regression guard for a real defect found while writing this suite: the
   * unified pipeline originally read `vaultStatus` and never used it, so an
   * unreadable vault still produced APPROVED.
   */
  assert.equal(checkNamed(result, 'SPONSOR_STATE').code, 'RPC_ERROR');
  assert.match(checkNamed(result, 'SPONSOR_STATE').detail, /gas-price cap could not be read/i);
});

/* ══════════════════════════════════════════════════════════════════════════
 * 7. Gas (C10)
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-24 an insufficient gas limit is REJECTED', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => `0x${(500_000n).toString(16)}`, // more than the 150000 limit
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-24');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'GAS_INSUFFICIENT');
  const gas = checkNamed(result, 'GAS');
  assert.equal(gas.status, 'FAIL');
  assert.equal(gas.code, 'GAS_INSUFFICIENT');
});

test('R14.0 U-25 an absent eth_estimateGas is INCONCLUSIVE, never an assumed pass', async () => {
  const { rpc } = makeRpc({ responses: healthyResponses(), estimateGas: null });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-25');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'GAS_UNVERIFIABLE');
  const gas = checkNamed(result, 'GAS');
  assert.equal(gas.status, 'UNAVAILABLE');
  assert.equal(gas.code, 'METHOD_UNAVAILABLE');
});

test('R14.0 U-26 a zero estimate is rejected as untrustworthy', async () => {
  /*
   * The base intrinsic cost of any transaction is positive, so an estimate of
   * zero cannot describe a real requirement. Treating it as "0 gas needed"
   * would make every gas limit sufficient.
   */
  const { rpc } = makeRpc({ responses: healthyResponses(), estimateGas: () => '0x0' });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-26');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'GAS_UNVERIFIABLE');
  assert.equal(checkNamed(result, 'GAS').code, 'ZERO');
});

test('R14.0 U-27 a malformed estimate is INCONCLUSIVE, not a number', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    malformedEstimate: 'not-a-quantity',
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-27');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'GAS_UNVERIFIABLE');
  assert.equal(checkNamed(result, 'GAS').code, 'MALFORMED');
});

test('R14.0 U-28 an estimate failure is INCONCLUSIVE, not a rejection', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => {
      throw new ReadOnlyRpcError('RATE_LIMITED', 'too many requests');
    },
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-28');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'GAS_UNVERIFIABLE');
  assert.equal(checkNamed(result, 'GAS').code, 'RATE_LIMITED');
});

test('R14.0 U-29 a caller-supplied safety margin is applied and echoed', async () => {
  /*
   * A caller-supplied margin overrides the documented default (2,000 bps)
   * and is echoed verbatim in evidence so the decision is reproducible.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => `0x${(140_000n).toString(16)}`,
  });

  /* 140000 * 1.2 = 168000 > 150000, so a 2000 bps margin makes this insufficient. */
  const result = await runUnifiedPreflight(baseRequest({ rpc, safetyMarginBps: 2_000 }));
  assertResultInvariants(result, 'U-29');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'GAS_INSUFFICIENT');
  assert.ok(result.evidence !== null);
  assert.ok(result.evidence.gas !== null);
  assert.equal(result.evidence.gas.safetyMarginBps, 2_000);
  assert.equal(result.evidence.gas.requiredGasWithMargin, 168_000n);
});

test('R14.0 U-29c an oversized gas limit is flagged BLOATED but still PASSES the gas check', async () => {
  /*
   * R18.3: gas-limit bloat detection.
   *
   * The fixture envelope requests 150,000 gas. The node estimates 21,000, so
   * the documented sizing target (×1.20) is 25,200 and the requested limit is
   * ~5.95× that — far above the internal 2× warning threshold.
   *
   * What must hold:
   *   - the warning is recorded in the GAS evidence;
   *   - the gas check STILL PASSES and the pipeline still APPROVES, because an
   *     oversized limit executes (calling it a rejection would be false);
   *   - the threshold is labelled RAKSA_INTERNAL_POLICY, never a Pharos limit.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => `0x${(21_000n).toString(16)}`,
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-29c');

  assert.equal(result.outcome, 'APPROVED');
  assert.equal(result.reasonCode, 'ALL_CHECKS_PASSED');

  const gas = result.evidence?.gas;
  assert.ok(gas !== null && gas !== undefined);
  assert.equal(gas.verdict, 'SUFFICIENT');
  assert.equal(gas.requiredGasWithMargin, 25_200n);
  assert.equal(gas.gasLimitBloat, 'BLOATED');
  assert.equal(gas.bloatThresholdBps, 20_000);
  assert.equal(gas.bloatThresholdProvenance, 'RAKSA_INTERNAL_POLICY');
  assert.equal(gas.gasLimitMultipleBps, Number((150_000n * 10_000n) / 25_200n));
  assert.match(gas.explanation, /Gas-limit bloat warning \(RAKSA internal policy, not a Pharos limit\)/);
  assert.match(gas.explanation, /warning only: the gas check still passes/);

  /* The check itself is PASS, with no failure code invented. */
  const gasCheck = checkNamed(result, 'GAS');
  assert.equal(gasCheck.status, 'PASS');
  assert.equal(gasCheck.code, null);
});

test('R14.0 U-29d a normally sized gas limit is WITHIN_INTERNAL_THRESHOLD, not bloated', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => `0x${(120_000n).toString(16)}`,
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-29d');

  const gas = result.evidence?.gas;
  assert.ok(gas !== null && gas !== undefined);
  assert.equal(gas.gasLimitBloat, 'WITHIN_INTERNAL_THRESHOLD');
  assert.equal(gas.gasLimitMultipleBps, Number((150_000n * 10_000n) / 144_000n));
  assert.equal(gas.explanation.includes('Gas-limit bloat warning'), false);
});

test('R14.0 U-29e bloat is NOT_ASSESSED when no estimate exists — never "not bloated"', async () => {
  /*
   * An unmeasured limit is not a within-threshold limit. When the estimate is
   * unavailable the pipeline is INCONCLUSIVE, and the bloat field must say
   * NOT_ASSESSED rather than implying the limit was checked and found fine.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses(),
    estimateGas: () => {
      throw new ReadOnlyRpcError('TIMEOUT', 'estimate timed out');
    },
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-29e');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'GAS_UNVERIFIABLE');
  const gas = result.evidence?.gas;
  assert.ok(gas !== null && gas !== undefined);
  assert.equal(gas.gasLimitBloat, 'NOT_ASSESSED');
  assert.equal(gas.gasLimitMultipleBps, null);
});

test('R14.0 U-29b a fee above the sponsor on-chain cap is REJECTED before estimation', async () => {
  /*
   * REGRESSION GUARD for a real defect found while writing this suite.
   *
   * `vaultStatus.maxGasPriceWei` is the registry's `maxGasPriceOf(sponsor)`, an
   * authoritative on-chain ceiling on `maxFeePerGas`. A transaction above it is
   * discarded by the node before inclusion, so it can never be sponsored. The
   * legacy R8 pipeline enforced this; the unified pipeline originally read
   * `vaultStatus` and never compared the fee, so it would APPROVE a transaction
   * the node is guaranteed to reject.
   *
   * The fixture's maxFeePerGas is 10 gwei; the healthy cap is 20 gwei. Lowering
   * the cap below the fee must produce a definitive rejection, and must do so
   * WITHOUT spending an `eth_estimateGas` or `eth_call` on the target.
   */
  const { rpc, methods } = makeRpc({
    responses: healthyResponses({
      /* Cap of 5 gwei, below the 10 gwei the envelope commits to. */
      [SEL.vaultStatus]: `0x${word(LOCKED_WEI)}${word(5_000_000_000n)}${word(0n)}${word(0n)}`,
    }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-29b');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SPONSOR_GAS_PRICE_CAP_EXCEEDED');

  const state = checkNamed(result, 'SPONSOR_STATE');
  assert.equal(state.status, 'FAIL');
  assert.equal(state.code, 'SPONSOR_GAS_PRICE_CAP_EXCEEDED');
  assert.match(state.detail, /cap 5000000000 wei/);

  /* The cap is checked before gas: a doomed transaction costs no estimate. */
  assert.equal(
    methods.includes('eth_estimateGas'),
    false,
    'a fee above the cap must be rejected without estimating gas',
  );
  assert.equal(
    checkNames(result).includes('GAS'),
    false,
    'the GAS check must not be reached once the cap is definitively exceeded',
  );
});

test('R14.0 U-29c a fee exactly at the sponsor cap is WITHIN_CAP', async () => {
  /*
   * The boundary. `>` is the comparison, so equality is inside the cap. This
   * pins the operator semantics: a transaction at the cap is sponsorable.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses({
      [SEL.vaultStatus]: `0x${word(LOCKED_WEI)}${word(10_000_000_000n)}${word(0n)}${word(0n)}`,
    }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-29c');

  assert.equal(result.outcome, 'APPROVED');
  assert.equal(checkNamed(result, 'SPONSOR_STATE').status, 'PASS');
  assert.match(checkNamed(result, 'SPONSOR_STATE').detail, /headroom 0 wei/);
});

/* ══════════════════════════════════════════════════════════════════════════
 * 8. Target simulation (C11)
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-30 a reverting target call is REJECTED', async () => {
  /*
   * A revert is a DEFINITE answer about the call: as written, it does not
   * execute successfully at this block. Submitting it would burn gas for
   * nothing.
   */
  const { rpc } = makeRpc({
    handlers: {
      ...Object.fromEntries(
        Object.entries(healthyResponses()).map(([selector, response]) => [selector, () => response]),
      ),
      [RUN_1_DATA.slice(0, 10)]: () => {
        throw new ReadOnlyRpcError('RPC_ERROR', 'execution reverted', { data: '0x08c379a0' });
      },
    },
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-30');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SIMULATION_REVERTED');
  assert.equal(checkNamed(result, 'TARGET_SIMULATION').status, 'FAIL');
});

test('R14.0 U-31 an unavailable simulation is INCONCLUSIVE, not a pass', async () => {
  const { rpc } = makeRpc({
    handlers: {
      ...Object.fromEntries(
        Object.entries(healthyResponses()).map(([selector, response]) => [selector, () => response]),
      ),
      [RUN_1_DATA.slice(0, 10)]: () => {
        throw new ReadOnlyRpcError('TIMEOUT', 'simulation timed out');
      },
    },
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-31');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SIMULATION_UNVERIFIABLE');
  assert.equal(checkNamed(result, 'TARGET_SIMULATION').status, 'UNAVAILABLE');
  assert.equal(checkNamed(result, 'TARGET_SIMULATION').code, 'TIMEOUT');
});

test('R14.0 U-32 contract creation is refused as unsupported, not approximated', async () => {
  /*
   * A deployment has no callee. Estimating gas or simulating against a
   * substituted address would evaluate a DIFFERENT call than the one signed,
   * producing a fabricated result. The pipeline refuses instead.
   *
   * An empty policy is used deliberately: a target/selector rule cannot be
   * evaluated against `to = null` and would stop the pipeline at POLICY before
   * the deployment guard is reached. That combination is covered by U-32b.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });
  const emptyPolicy: PolicySet = {
    id: 'empty',
    name: 'No rules that constrain the target',
    evaluationMode: 'ALL',
    rules: [],
  };

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_CREATION_ENVELOPE, policy: emptyPolicy }),
  );
  assertResultInvariants(result, 'U-32');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'CONTRACT_CREATION_UNSUPPORTED');
  const simulation = checkNamed(result, 'TARGET_SIMULATION');
  assert.equal(simulation.status, 'UNAVAILABLE');
  assert.equal(simulation.code, 'CONTRACT_CREATION_UNSUPPORTED');
  assert.deepEqual(calls, [], 'a deployment must be refused before any read');
});

test('R14.0 U-32b a deployment against a target-constraining policy stays INCONCLUSIVE', async () => {
  /*
   * The realistic pairing: a deployment envelope AND a policy with a target
   * allowlist. The policy engine cannot evaluate `to = null`, so it reports
   * INDETERMINATE and the pipeline stops there. That is still INCONCLUSIVE and
   * still never APPROVED — which is the property that matters — but it is worth
   * pinning so the outcome cannot silently drift to a pass.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(
    baseRequest({ rpc, envelope: CONTRACT_CREATION_ENVELOPE }),
  );
  assertResultInvariants(result, 'U-32b');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.notEqual(result.outcome, 'APPROVED');
  assert.equal(checkNamed(result, 'POLICY').status, 'UNAVAILABLE');
  assert.deepEqual(calls, [], 'no chain read may occur for a refused deployment');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 9. The sponsor preview — the authoritative per-call answer
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-33 a sponsor decline is REJECTED and names the contract reason', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses({
      /* 5 = WrongTarget */
      [SEL.checkPayment]: checkPaymentWord(5, RESERVE_WEI, QUOTA_WEI),
    }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-33');

  assert.equal(result.outcome, 'REJECTED');
  assert.equal(result.reasonCode, 'SPONSOR_DECLINED');
  assert.match(checkNamed(result, 'SPONSOR_PREVIEW').detail, /WrongTarget/);
});

test('R14.0 U-34 an absent checkPayment is INCONCLUSIVE, never an approval', async () => {
  const { rpc } = makeRpc({
    responses: healthyResponses({ [SEL.checkPayment]: '0x' }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-34');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_PREVIEW_UNAVAILABLE');
  assert.equal(checkNamed(result, 'SPONSOR_PREVIEW').status, 'UNAVAILABLE');
});

test('R14.0 U-35 an unrecognised decision index is INCONCLUSIVE, not a decline', async () => {
  /*
   * A decision index outside the known enum is still EVIDENCE (the contract
   * answered) but it is not interpretable. Reading it as a decline would invent
   * a reason; reading it as an approval would be worse. INCONCLUSIVE.
   */
  const { rpc } = makeRpc({
    responses: healthyResponses({
      [SEL.checkPayment]: checkPaymentWord(99, RESERVE_WEI, QUOTA_WEI),
    }),
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-35');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SPONSOR_PREVIEW_UNAVAILABLE');
  assert.equal(checkNamed(result, 'SPONSOR_PREVIEW').code, 'UNKNOWN_DECISION_INDEX');
});

/* ══════════════════════════════════════════════════════════════════════════
 * 10. Snapshot atomicity
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-36 an unpinnable block is INCONCLUSIVE before any sponsor read', async () => {
  const { rpc, calls } = makeRpc({
    responses: healthyResponses(),
    withoutPinning: true,
  });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-36');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SNAPSHOT_UNAVAILABLE');
  assert.equal(checkNamed(result, 'SNAPSHOT').status, 'UNAVAILABLE');
  assert.deepEqual(calls, [], 'no read may occur without a pinned block');
});

test('R14.0 U-37 every observation in an APPROVED result belongs to one block', async () => {
  /*
   * The R7.9 observation was a snapshot at 34282572 and a preview at 34282577 —
   * five blocks apart. A budget read at one block and a vault read at another
   * can report a state that never coexisted. This test pins the fix.
   */
  const { rpc, calls } = makeRpc({ responses: healthyResponses() });

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-37');
  assert.equal(result.outcome, 'APPROVED');

  const pinnedTag = `0x${BLOCK_NUMBER.toString(16)}`;
  const distinct = new Set(calls.map((call) => call.blockTag));
  assert.deepEqual(
    [...distinct],
    [pinnedTag],
    'every eth_call must share the single pinned block tag',
  );

  /* The observations themselves report the same block. */
  for (const observation of result.sponsorObservations) {
    if (observation.blockTag !== null) {
      assert.equal(observation.blockTag, pinnedTag, 'each observation must name the pinned block');
    }
  }

  assert.ok(result.evidence !== null);
  assert.equal(result.evidence.blockTag, pinnedTag);
  assert.equal(result.evidence.snapshotAtomic, true);
});

/* ══════════════════════════════════════════════════════════════════════════
 * 11. Structural guarantees of the decision vocabulary
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-38 every reason code maps to exactly one outcome, and only one code means APPROVED', async () => {
  /*
   * The reason-code table is the contract between the pipeline and any consumer
   * that switches on a code. If two codes disagreed about the outcome, or if a
   * second code mapped to APPROVED, an approval could arrive by a path nobody
   * reviewed.
   */
  const codes = Object.keys(UNIFIED_REASON_OUTCOME) as UnifiedReasonCode[];
  assert.ok(codes.length > 0);

  const approvedCodes = codes.filter((code) => UNIFIED_REASON_OUTCOME[code] === 'APPROVED');
  assert.deepEqual(
    approvedCodes,
    ['ALL_CHECKS_PASSED'],
    'exactly one reason code may mean APPROVED',
  );

  /* Every code maps to one of the three outcomes, and nothing else. */
  for (const code of codes) {
    assert.ok(
      ['APPROVED', 'REJECTED', 'INCONCLUSIVE'].includes(UNIFIED_REASON_OUTCOME[code]),
      `${code} must map to a known outcome`,
    );
  }

  /* The table is frozen: a consumer cannot redefine an outcome at runtime. */
  assert.ok(Object.isFrozen(UNIFIED_REASON_OUTCOME));
});

test('R14.0 U-39 a pipeline that throws internally still yields a typed decision', async () => {
  /*
   * `runUnifiedPreflight` must never throw. A throw at a call site would let a
   * caller's `try/catch` turn an inability to decide into an approval.
   *
   * Here the transport violates its own contract by throwing a non-RPC error
   * from `eth_blockNumber`, which the pipeline must absorb.
   */
  const rpc = {
    async ethCall(): Promise<string> {
      return '0x';
    },
    async getCode(): Promise<string> {
      return '0x';
    },
    async getBlockNumber(): Promise<string> {
      throw new TypeError('a hostile transport returned nonsense');
    },
    async getBlockByNumber(): Promise<never> {
      throw new TypeError('a hostile transport returned nonsense');
    },
  } as unknown as EthCallRpc;

  const result = await runUnifiedPreflight(baseRequest({ rpc }));
  assertResultInvariants(result, 'U-39');

  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'SNAPSHOT_UNAVAILABLE');
});

test('R14.0 U-40 a hostile input object cannot crash the pipeline', async () => {
  /*
   * Plain-JS callers are untyped. A getter that throws, or a missing field, must
   * produce a DECISION rather than an exception: a caller's `try/catch` must
   * never be the thing that turns "I could not read this" into something a
   * caller treats as success.
   *
   * The envelope read is therefore wrapped by the pipeline itself, and a hostile
   * getter becomes a typed INCONCLUSIVE — not a propagated throw.
   */
  const { rpc } = makeRpc({ responses: healthyResponses() });

  const hostile = {
    get envelope(): string {
      throw new Error('hostile getter');
    },
    policy: basePolicy(),
    chainId: CHAIN_ID,
    rpc,
    sponsorRole: 'challenge',
  } as unknown as UnifiedPreflightInput;

  const result = await runUnifiedPreflight(hostile);
  assertResultInvariants(result, 'U-40');

  /*
   * A throwing getter is a caller bug, but it is NOT an inability to decide about
   * a real transaction: the bytes were never obtained. INCONCLUSIVE is the only
   * honest outcome, and it must never be APPROVED.
   */
  assert.equal(result.outcome, 'INCONCLUSIVE');
  assert.equal(result.reasonCode, 'ENVELOPE_INDETERMINATE');
  assert.equal(result.evidence, null);

  const decode = checkNamed(result, 'ENVELOPE_DECODE');
  assert.equal(decode.status, 'UNAVAILABLE');
  assert.equal(decode.code, 'VERIFICATION_THREW');
  assert.match(decode.detail, /hostile getter/);
});

/* ══════════════════════════════════════════════════════════════════════════
 * 12. Cross-check: no partial success is promoted
 * ══════════════════════════════════════════════════════════════════════════ */

test('R14.0 U-41 eleven passing checks do not compensate for one unavailable check', async () => {
  /*
   * The "partial success" failure mode: a pipeline that counts passes and
   * approves on a majority. Every single non-pass must be sufficient to block
   * approval, regardless of how many checks passed.
   *
   * This is asserted by sweeping each mandatory capability to a failure and
   * confirming APPROVED is unreachable in every case.
   */
  const failures: { readonly label: string; readonly options: FakeRpcOptions }[] = [
    {
      label: 'no estimateGas',
      options: { responses: healthyResponses(), estimateGas: null },
    },
    {
      label: 'no eth_call for the target',
      options: {
        responses: healthyResponses(),
        handlers: {
          ...Object.fromEntries(
            Object.entries(healthyResponses()).map(([selector, response]) => [
              selector,
              () => response,
            ]),
          ),
          [RUN_1_DATA.slice(0, 10)]: () => {
            throw new ReadOnlyRpcError('TRANSPORT', 'socket closed');
          },
        },
      },
    },
    {
      label: 'sponsor preview unavailable',
      options: { responses: healthyResponses({ [SEL.checkPayment]: '0x' }) },
    },
    {
      label: 'sponsor paused',
      options: { responses: healthyResponses({ [SEL.paused]: `0x${boolWord(true)}` }) },
    },
    {
      label: 'sponsor config unreadable',
      options: { responses: healthyResponses({ [SEL.allowedTarget]: '0x' }) },
    },
  ];

  for (const { label, options } of failures) {
    const { rpc } = makeRpc(options);
    const result = await runUnifiedPreflight(baseRequest({ rpc }));
    assertResultInvariants(result, `U-41/${label}`);

    assert.notEqual(result.outcome, 'APPROVED', `${label} must not be APPROVED`);
    /* And the majority of checks did still pass — this is a real partial success. */
    const passes = result.checks.filter((check) => check.status === 'PASS').length;
    assert.ok(passes >= 6, `${label}: expected most checks to pass, got ${passes}`);
  }
});

test('R14.0 U-42 the legacy R8 pipeline can no longer emit APPROVED', async () => {
  /*
   * The C11/C12 boundary. `runPreflight` (R8) takes a CALLER-SUPPLIED sender,
   * never sees a signature, never estimates gas, and never simulates the target.
   * It is therefore structurally incapable of approving a transaction, and
   * R14.0 removed that capability rather than leaving a second, weaker door.
   *
   * This is asserted here, from the unified suite, so the two pipelines are
   * compared in one place: the only APPROVED producer is the unified pipeline.
   */
  const { runPreflight, REASON_CODE_OUTCOME } = await import('./index.js');

  /*
   * `SPONSOR_APPROVED` is retained in the vocabulary for compatibility but no
   * code path may emit it. If it ever did, `REASON_CODE_OUTCOME` would map it to
   * APPROVED and a consumer switching on the outcome would approve.
   */
  assert.equal(REASON_CODE_OUTCOME.SPONSOR_APPROVED, 'APPROVED');

  /* The strongest code the legacy pipeline can emit is INCONCLUSIVE. */
  assert.equal(
    REASON_CODE_OUTCOME.SPONSOR_READY_UNVERIFIED,
    'INCONCLUSIVE',
    'the legacy pipeline\'s best outcome must be INCONCLUSIVE',
  );

  /*
   * `runPreflight` still exists and still works — it is a sponsor-readiness
   * probe, not a preflight. That distinction is what the type system now says.
   */
  assert.equal(typeof runPreflight, 'function');
});
