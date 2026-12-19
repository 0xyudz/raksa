/**
 * Web application SDK integration layer.
 *
 * The only place in the web application that imports RAKSA SDK code. It calls
 * one SDK function for offline evaluation (`submitVerifiedEnvelope`, the
 * published transport-less submission boundary) and one for live evaluation
 * (`runUnifiedPreflight`, with an injected read-only transport), then maps the
 * result into display vocabulary.
 *
 * It performs no cryptography, policy logic, or decision-making of its own.
 * Every verdict and piece of evidence was produced by the SDK. Display evidence
 * comes from the submission result's own evidence, built from the same
 * evaluation that produced the verdict; there is no second verification call,
 * so the sender, hash and verdict cannot describe different inputs. The web
 * layer only chooses display labels and presents evidence fields.
 */

import {
  ATLANTIC_CHAIN_ID,
  SUBMISSION_PROTOCOL,
  SUBMISSION_TRANSACTION_TYPE,
} from '../application/pharos-0x53/index.js';

export { evaluateEnvelope } from './sdk/offline.js';
export { evaluateEnvelopeLive } from './sdk/live.js';
export type {
  DisplayState,
  EvaluateLiveOptions,
  EvaluateOptions,
  LiveActivationAssessment,
  LiveCheck,
  LiveGasAssessment,
  LiveObservation,
  LiveObservations,
  LivePreflightEvaluation,
  LiveSimulationAssessment,
  LiveWatermarkAssessment,
  PolicyEvidence,
  PolicyRuleSummary,
  PolicyState,
  PreflightEvaluation,
  RuleEvidence,
  TransactionEvidence,
  VerificationEvidence,
  VerificationState,
} from './sdk/types.js';

/**
 * Values re-exported from the SDK so the API can report what the *build* was
 * compiled against, distinct from anything observed over the network.
 */
export const SDK_FACTS = Object.freeze({
  submissionProtocol: SUBMISSION_PROTOCOL,
  transactionType: `0x${SUBMISSION_TRANSACTION_TYPE.toString(16)}`,
  /** The chain id the SDK's own submission boundary is bound to. */
  atlanticChainId: ATLANTIC_CHAIN_ID.toString(),
});
