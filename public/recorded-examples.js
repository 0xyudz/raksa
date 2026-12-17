/*
 * RAKSA — recorded example envelopes and recorded broadcasts.
 *
 * Generated from repository evidence files:
 *   evidence/step2/run1-signed.json, run1-preflight.json
 *   evidence/step2/run0-signed.json, run0-preflight.json
 *   reports/R18.1/ONCHAIN_EVIDENCE.md, reports/STEP2/CHALLENGE_02_RESULT.md
 *
 * These are recorded test vectors and historical records. They are NOT live
 * state, NOT proof of current chain conditions, and contain NO key material:
 * signed envelopes are already-signed transaction bytes, not private keys.
 */
globalThis.RAKSA_RECORDED_EXAMPLES = Object.freeze([
  {
    "id": "run1",
    "title": "run(1) — approved preflight",
    "call": "run(1)",
    "target": "0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983",
    "selector": "0xa444f5e9",
    "purpose": "Calls run(1) on the ChallengeSponsor ReferenceApp. This is the recorded vector that reached APPROVED / ALL_CHECKS_PASSED in live preflight at block 34,435,842. Nothing was broadcast for this envelope.",
    "note": "Recorded example. A live preflight approval is a verdict about one pinned block: submitted:false, no broadcast, and state may change before any external submission.",
    "envelope": "0x53f8a5830a823102808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000001c094fa219f1493d5ee63cebc266327e40f0a299d431b8080a0cd4aac6394819eec1bb00b0879ccb155e1c05261986efb9c7fe387974b4f844fa04697143dfce7464d6159ae74ef9c8e3d1133ad1da1ecd4d98a0d10712675dd89",
    "byteLength": 168,
    "sender": "0xee860b6c3bc592459f3566dfbcc376cc057330bc",
    "payer": "0xfa219f1493d5ee63cebc266327e40f0a299d431b",
    "role": "A",
    "transactionHash": "0x2147fd9e0283f68cb3f2950b2c7fdfa9649f5aa82dbf45f919a8b454a9c40f5f",
    "verified": true,
    "broadcast": false,
    "recorded": {
      "outcome": "APPROVED",
      "reasonCode": "ALL_CHECKS_PASSED",
      "reason": "Every mandatory check passed at block 34435842: the envelope is canonical, the sender signature recovered to 0xee860b6c3bc592459f3566dfbcc376cc057330bc, payer authorization is delegated to and satisfied by the sponsor preview, policy passed, chain identity matched, sponsor state was read, gas was sufficient, the target call simulated successfully, and the sponsor preview approved. This is a PREFLIGHT: nothing was signed, broadcast, or included, and state may change before any submission.",
      "blockNumber": "34435842",
      "blockTag": "0x20d7302",
      "blockHash": "0x071f76bf41b4acb66ca0877c560ed965c5e00e1910fd840d8895b63de222e600",
      "snapshotAtomic": true,
      "checks": [
        {
          "name": "ENVELOPE_DECODE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SENDER_SIGNATURE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "PAYER_AUTHORIZATION",
          "status": "DELEGATED",
          "mandatory": true
        },
        {
          "name": "POLICY",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "CHAIN_IDENTITY",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SPONSOR_ROLE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SNAPSHOT",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SPONSOR_STATE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SENDER_ACTIVATION",
          "status": "UNAVAILABLE",
          "mandatory": false
        },
        {
          "name": "GAS",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "TARGET_SIMULATION",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SPONSOR_PREVIEW",
          "status": "PASS",
          "mandatory": true
        }
      ],
      "gas": {
        "requestedGasLimit": "150000",
        "safetyMarginBps": 0,
        "verdict": "SUFFICIENT",
        "estimatedGas": "29022",
        "requiredGasWithMargin": "29022",
        "failureKind": null,
        "explanation": "The requested gas limit 150000 covers the node's estimate 29022 (no safety margin applied: the product defines none). This is an estimate at one block, not a guarantee of execution."
      },
      "simulation": {
        "verdict": "SUCCEEDED",
        "transactionHash": "0x2147fd9e0283f68cb3f2950b2c7fdfa9649f5aa82dbf45f919a8b454a9c40f5f",
        "blockTag": "0x20d7302",
        "returnData": "0x0000000000000000000000000000000000000000000000000000000000000001",
        "failureKind": null,
        "explanation": "The target call executed against the pinned block without reverting. This is execution simulation only: it is not inclusion, not a gas guarantee, and not proof the transaction will be mined."
      },
      "activation": {
        "status": "UNKNOWN",
        "authoritative": false,
        "blocking": false
      },
      "watermark": {
        "verdict": "UNKNOWN",
        "blocking": false
      },
      "sponsorObservations": [
        {
          "state": "VERIFIED_ZERO",
          "value": false
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "0xa444f5e9"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "300000"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": {
            "lockedWei": "409995033081000000000",
            "maxGasPriceWei": "20000000000",
            "pendingExitWei": "0",
            "exitReadyBlock": "0"
          }
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": true
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "18500000000000000"
        }
      ],
      "guarantees": {
        "senderSignatureVerified": true,
        "evidenceBoundToTransaction": true,
        "signed": false,
        "broadcast": false,
        "willPayInvoked": false,
        "guaranteesInclusion": false,
        "stateMayChangeAfterPreflight": true
      },
      "submitted": false,
      "transactionHash": "0x2147fd9e0283f68cb3f2950b2c7fdfa9649f5aa82dbf45f919a8b454a9c40f5f",
      "sender": "0xee860b6c3bc592459f3566dfbcc376cc057330bc",
      "payer": "0xfa219f1493d5ee63cebc266327e40f0a299d431b",
      "role": "A",
      "broadcast": false
    },
    "source": "evidence/step2/run1-signed.json + evidence/step2/run1-preflight.json"
  },
  {
    "id": "run0",
    "title": "run(0) — inconclusive preflight (gas unverifiable)",
    "call": "run(0)",
    "target": "0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983",
    "selector": "0xa444f5e9",
    "purpose": "Calls run(0) on the ChallengeSponsor ReferenceApp. This is the recorded vector whose live preflight correctly returned INCONCLUSIVE / GAS_UNVERIFIABLE at block 34,435,830 because gas estimation reverted: the call does not execute as written.",
    "note": "Recorded example. The same signed bytes were later broadcast externally, after explicit owner authorization, as Challenge 02 and were included at block 34,436,810 with receipt status 0x0 (reverted). That later broadcast is separate from the recorded preflight result.",
    "envelope": "0x53f8a5830a823102808502540be400830249f0948c8bd92385a2945b1c9dc3e6e33b4b24e09c098380a4a444f5e90000000000000000000000000000000000000000000000000000000000000000c094fa219f1493d5ee63cebc266327e40f0a299d431b8080a0c35907a0021c404b92d74c774926757f85d8b294165d4cb2110c06141092950ba0221a716aedbbba7a9a0f6c19ee53afc9a7dc5e3ed954b1237b175b611e102347",
    "byteLength": 168,
    "sender": "0xee860b6c3bc592459f3566dfbcc376cc057330bc",
    "payer": "0xfa219f1493d5ee63cebc266327e40f0a299d431b",
    "role": "A",
    "transactionHash": "0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c",
    "verified": true,
    "broadcast": false,
    "recorded": {
      "outcome": "INCONCLUSIVE",
      "reasonCode": "GAS_UNVERIFIABLE",
      "reason": "Inconclusive: PAYER_AUTHORIZATION ΓÇö payerData is 0 bytes, not a 65-byte EOA signature, so the payer is a contract account. Contract-payer authorization cannot be verified locally and is delegated to the sponsor's own checkPayment preview, which must pass for approval. | GAS ΓÇö Gas estimation reverted; the target call does not execute as written.",
      "blockNumber": "34435830",
      "blockTag": "0x20d72f6",
      "blockHash": "0x455c8d7a1ff9f293c3cb87470169efabc3ea74a5d186e235728fdb318c647bd7",
      "snapshotAtomic": true,
      "checks": [
        {
          "name": "ENVELOPE_DECODE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SENDER_SIGNATURE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "PAYER_AUTHORIZATION",
          "status": "DELEGATED",
          "mandatory": true
        },
        {
          "name": "POLICY",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "CHAIN_IDENTITY",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SPONSOR_ROLE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SNAPSHOT",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SPONSOR_STATE",
          "status": "PASS",
          "mandatory": true
        },
        {
          "name": "SENDER_ACTIVATION",
          "status": "UNAVAILABLE",
          "mandatory": false
        },
        {
          "name": "GAS",
          "status": "UNAVAILABLE",
          "mandatory": true
        }
      ],
      "gas": {
        "requestedGasLimit": "150000",
        "safetyMarginBps": 0,
        "verdict": "UNAVAILABLE",
        "estimatedGas": null,
        "requiredGasWithMargin": null,
        "failureKind": "REVERT",
        "explanation": "Gas estimation reverted; the target call does not execute as written."
      },
      "simulation": null,
      "activation": {
        "status": "UNKNOWN",
        "authoritative": false,
        "blocking": false
      },
      "watermark": {
        "verdict": "UNKNOWN",
        "blocking": false
      },
      "sponsorObservations": [
        {
          "state": "VERIFIED_ZERO",
          "value": false
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "0xa444f5e9"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "300000"
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": {
            "lockedWei": "409995033081000000000",
            "maxGasPriceWei": "20000000000",
            "pendingExitWei": "0",
            "exitReadyBlock": "0"
          }
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": true
        },
        {
          "state": "VERIFIED_NON_ZERO",
          "value": "18500000000000000"
        }
      ],
      "guarantees": {
        "senderSignatureVerified": true,
        "evidenceBoundToTransaction": true,
        "signed": false,
        "broadcast": false,
        "willPayInvoked": false,
        "guaranteesInclusion": false,
        "stateMayChangeAfterPreflight": true
      },
      "submitted": false,
      "transactionHash": "0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c",
      "sender": "0xee860b6c3bc592459f3566dfbcc376cc057330bc",
      "payer": "0xfa219f1493d5ee63cebc266327e40f0a299d431b",
      "role": "A",
      "broadcast": false
    },
    "source": "evidence/step2/run0-signed.json + evidence/step2/run0-preflight.json"
  }
]);
globalThis.RAKSA_RECORDED_BROADCASTS = Object.freeze([
  {
    "id": "A",
    "label": "R18.1 A — funded role",
    "role": "A",
    "transactionHash": "0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d",
    "blockNumber": "34421069",
    "status": "0x1",
    "statusLabel": "success",
    "gasUsed": "34266",
    "note": "Sponsored by ChallengeSponsor; sender native balance unchanged. Executed externally after explicit authorization."
  },
  {
    "id": "B",
    "label": "R18.1 B — funded role",
    "role": "B",
    "transactionHash": "0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d",
    "blockNumber": "34421113",
    "status": "0x1",
    "statusLabel": "success",
    "gasUsed": "34266",
    "note": "Sponsored by ChallengeSponsor; sender native balance unchanged. Executed externally after explicit authorization."
  },
  {
    "id": "C",
    "label": "R18.1 C — zero quota role",
    "role": "C",
    "transactionHash": "0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35",
    "blockNumber": "34421140",
    "status": "0x0",
    "statusLabel": "included and reverted",
    "gasUsed": "28612",
    "note": "Preflight predicted REJECTED / SPONSOR_DECLINED. The node still accepted it; it was included and reverted, and C paid its own gas."
  },
  {
    "id": "challenge02",
    "label": "Challenge 02 — run(0) vector",
    "role": "A",
    "transactionHash": "0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c",
    "blockNumber": "34436810",
    "status": "0x0",
    "statusLabel": "included and reverted",
    "gasUsed": "34233",
    "note": "Same bytes as the recorded run(0) example. Preflight was INCONCLUSIVE / GAS_UNVERIFIABLE. Broadcast externally on explicit authorization; sponsor paid, sender paid nothing, and the per-sender budget moved from 0.0185 to 0.017 PROS."
  }
]);
