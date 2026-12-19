# QUICK START — Eksekusi Wallet A/B/C di Pharos Atlantic

> **Dokumen historis (diperbarui R18.9).** Panduan ini ditulis saat eksekusi
> masih diblokir; status di bawah mencerminkan eksekusi yang benar-benar terjadi.
> Sumber kebenaran publik sekarang adalah [`README.md`](README.md),
> [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md), dan
> [`docs/README.md`](docs/README.md). Catatan audit lokal di `reports/` tidak ikut
> di-commit.

**Status saat ini: `EXECUTED ON ATLANTIC`.** Tiga transaksi `0x53` sudah
ditandatangani, di-broadcast, dan dikonfirmasi receipt:

| Role | Hash | Status |
|---|---|---|
| A | [`0x43109054…`](https://atlantic.pharosscan.xyz/tx/0x43109054c4406e7a4ec7273b5a2e080abab008b0633e79ddb90ea505c3cec61d) | `0x1` sukses, disponsori |
| B (kontrol) | [`0xb9dfb9b8…`](https://atlantic.pharosscan.xyz/tx/0xb9dfb9b8c37db4b2bc0698c1a7148c7501e8f3e936cb907c43d581212ec3b24d) | `0x1` sukses, disponsori |
| C | [`0xb3b00898…`](https://atlantic.pharosscan.xyz/tx/0xb3b0089899764cebf3a1e95bcdaeb84f9219e63ba4d3130f44fe4c7a964b7f35) | `0x0` revert, C bayar sendiri |

Challenge 02 (Boundary 1): [`0x7b30dce5…`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c) — blok 34,436,810, `status 0x0`.

Detail lengkap: [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) dan `evidence/final/`.

> **PERINGATAN (dipertahankan).** Versi lama file ini memuat klasifikasi
> `SUBMISSION READY — VERIFIED` beserta angka dampak budget
> (`A -292220000000, B -292220000000, C 0`) **sebelum** ada transaksi apa pun.
> Itu adalah bukti yang dikarang. Angka-angka itu sudah dihapus, dan angka yang
> sekarang ada di tabel di atas berasal dari receipt nyata, bukan dari rencana.

---

## 1. Prasyarat

```bash
node --version            # >= 20
npm run build             # CLI berjalan dari dist/
```

> **Catatan status (R18.9).** Izin pemakaian ulang wallet kemudian diberikan
> oleh project owner; A/B/C dieksekusi pada R18.1. Vektor resmi Challenge 01
> adalah preview read-only sponsor (C `payerData` spoof dan A `value = 1`),
> bukan transaksi C di §4.

Dan izin organizer untuk salah satu dari:

- "Wallets A/B/C boleh dipakai ulang", atau
- "Ini key hasil rotasi: …"

Untuk Challenge 02, spesifikasi vektor revert resmi kemudian diberikan oleh
Step 2 guide (`run(0)` → `ZeroInput()`, `0xaf458c07`) dan diverifikasi on-chain
sebelum broadcast. RAKSA tidak mengarang vektor ini.

---

## 2. Verifikasi setup (5 menit, read-only)

```bash
# 1. Konektivitas jaringan — harus 7/7
node scripts/live-validation.mjs

# 2. Turunkan alamat A/B/C dari env (tanpa menandatangani apa pun)
node --env-file=.env dist/application/challenge-wallets/cli.js --derive

# 3. Snapshot baseline untuk perbandingan nanti
node scripts/readonly-sponsor-state.mjs > baseline.json
```

Kalau `live-validation.mjs` tidak 7/7, **berhenti**. Endpoint yang tidak stabil
tidak bisa menghasilkan preflight yang bisa dipercaya.

---

## 3. Tiga perintah yang nyata

Tidak ada `--envelope … --wallet … --sign --submit` dalam satu baris. Menandatangani
dan mem-broadcast adalah **dua perintah terpisah**:

```bash
# A. Tanda tangani (offline, tanpa RPC sama sekali)
node dist/application/preflight/cli.js sign --role C --to <addr> --data <hex> \
  --gas-limit 100000 --max-fee-per-gas 10000000000 --payer <sponsor> --json

# B. Preflight envelope yang SUDAH ditandatangani (read-only)
node dist/application/preflight/cli.js preflight --envelope <hex> --policy policy.json --json

# C. Broadcast — hanya jika B menyatakan APPROVED
node dist/application/preflight/cli.js submit --payload <hex> --broadcast --json
```

`submit` **tidak mengirim apa pun** tanpa `--broadcast`. Ini diuji secara
perilaku di `cli-r18.test.ts` (C-7): jumlah request harus nol.

---

## 4. Challenge 01 — sponsor menolak (kuota tetap utuh)

Vektor resminya: **akun tanpa kuota** (C) mencoba transaksi yang di-sponsor.
Sponsor harus menolak.

```bash
node dist/application/preflight/cli.js sign \
  --role C \
  --to 0x8c8bd92385a2945b1c9dc3e6e33b4b24e09c0983 \
  --data 0xa444f5e90000000000000000000000000000000000000000000000000000000000000001 \
  --gas-limit 100000 --max-fee-per-gas 10000000000 \
  --payer 0xfa219F1493D5ee63cEbC266327E40F0A299D431B --json > c01-signed.json
```

> **Catatan penting.** Ini **bukan** vektor "pemalsuan tanda tangan". Sebuah
> tanda tangan sender harus recover ke alamat sender itu sendiri; RAKSA menolak
> merakit transaksi yang tanda tangannya tidak cocok. Dokumen lama menyebut
> "C spoofs A" dengan `payerData` palsu — itu salah paham terhadap produk dan
> terhadap protokol.

Preflight, lalu cek kuota tidak berubah:

```bash
node dist/application/preflight/cli.js preflight \
  --envelope "$(node -e "console.log(JSON.parse(require('fs').readFileSync('c01-signed.json','utf8')).serialized)")" \
  --policy policy.json --sponsor-role challenge --json > c01-preflight.json

node scripts/readonly-sponsor-state.mjs > after-c01.json
diff <(jq '.accounts' baseline.json) <(jq '.accounts' after-c01.json)   # harus kosong
```

---

## 5. Challenge 02 — target revert tapi tetap included

**Sudah dieksekusi (Boundary 1):** vektor didefinisikan oleh Step 2 guide:
`run(0)` pada ReferenceApp revert dengan `ZeroInput()` (`0xaf458c07`).
Transaksi [`0x7b30dce5…`](https://atlantic.pharosscan.xyz/tx/0x7b30dce599051cb7273015b42a2915a22f209c4899056ef872ff93fa0bb1221c)
ada di blok 34,436,810, `status 0x0`; kuota turun 1.5e15 wei, sponsor membayar
34,233e9 wei, sender membayar 0. Preflight RAKSA untuk bytes itu
`INCONCLUSIVE` / `GAS_UNVERIFIABLE`; tidak ada refund reservasi yang teramati
sampai blok 34,436,947. Detail: [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md)
§"Boundary 1" dan `evidence/step2/`.

---

## 6. B Control — sukses bersih

B (punya kuota 0.01 PROS) melakukan `run(1)` dengan gas normal. Alurnya sama:
`sign --role B` → `preflight` → `submit --broadcast`.

Verifikasi: `status = 0x1`, `type = 0x53`, kuota B berkurang sebesar biaya gas,
saldo B tidak berubah.

`receipt` membaca receipt untuk transaksi yang **sudah included**:

```bash
node dist/application/preflight/cli.js receipt --tx-hash <hash> --json
```

Ini murni read (`eth_getTransactionReceipt` kini ada di allowlist read-only). Tidak
bisa menyebabkan inklusi, tidak bisa menandatangani, tidak memakai kuota. Tiga
jawaban yang jujur:

| Hasil | Arti |
|---|---|
| `FOUND` | Node mengembalikan receipt. `status` di-echo apa adanya (`0x1` sukses, `0x0` revert). |
| `NOT_FOUND` | Node mengembalikan `null`: pending, atau tidak pernah dikirim. **Bukan** bukti gagal. |
| `UNREADABLE` | Pembacaan gagal. Tidak adanya bukti, bukan verdict. |

RAKSA tidak pernah menyimpulkan apa pun dari receipt yang tidak benar-benar diterima.

---

## 7. Menulis bukti

Isi [`SUBMISSION_PROOF.md`](SUBMISSION_PROOF.md) **hanya** dengan fakta yang
benar-benar teramati:

- hash transaksi nyata (atau "not submitted" bila ditolak sebelum inklusi),
- receipt nyata, atau "N/A" bila tidak pernah inklusi,
- snapshot kuota sebelum/sesudah,
- nomor blok + hash blok.

**Jangan** menulis klasifikasi `SUBMISSION READY — VERIFIED` kecuali semua angka
di atas berasal dari chain. Klasifikasi itu adalah kesimpulan, bukan target.

---

## 8. Troubleshooting

| Gejala | Tindakan |
|---|---|
| Endpoint timeout | Ulangi; endpoint publik membatasi burst |
| Preflight `INCONCLUSIVE` | **Jangan** submit. Perbaiki transport dulu |
| `submit` tanpa `--broadcast` | Memang tidak mengirim; itu gate-nya |
| `submit` → `outcomeUnknown: true` | Mungkin sudah masuk mempool. **Cek hash**, jangan retry buta |
| `receipt` → `NOT_FOUND` | Node belum tahu hash: pending atau tidak pernah dikirim. Bukan bukti gagal |
| `receipt` → `UNREADABLE` | Pembacaan gagal; tidak ada bukti, jangan simpulkan apa pun |
| Policy dari file → `POLICY_INDETERMINATE` | Bound > 2^53−1 tidak bisa lewat JSON; lihat catatan di bawah |

**Batasan JSON policy.** JSON tidak punya `bigint`. Bound di atas `2^53−1`
menjadi `number` yang tidak eksak saat dibaca, dan engine menjawab
`POLICY_INDETERMINATE` daripada membulatkan diam-diam. Diuji di
`parity-r18.test.ts` (P-7).

---

## 9. Ringkasan perintah

```bash
npm run build
node scripts/live-validation.mjs
node --env-file=.env dist/application/challenge-wallets/cli.js --derive
node scripts/readonly-sponsor-state.mjs > baseline.json

node dist/application/preflight/cli.js sign     --role <A|B|C> … --json
node dist/application/preflight/cli.js preflight --envelope <hex> --policy policy.json --json
node dist/application/preflight/cli.js submit   --payload <hex> --broadcast --json

node scripts/readonly-sponsor-state.mjs > after.json
```

---

## 10. File terkait

- **Panduan lengkap:** `EXECUTION_GUIDE.md`
- **Checklist organizer (historis):** `ORGANIZER_UNBLOCKING_CHECKLIST.md`
- **Status dan bukti publik:** `SUBMISSION_PROOF.md` dan `README.md`

---

**Status akhir:** izin organizer untuk reuse wallet sudah diberikan pada R18.1;
eksekusi A/B/C dan Challenge 02 tercatat di `SUBMISSION_PROOF.md`.
