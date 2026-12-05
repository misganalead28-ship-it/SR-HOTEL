# Sidama Rediet Hotel — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Integrity:** Every domain document (`system_users`, `inventory`, `movements`, `requisitions`, `employees`, `loans`, `payroll_runs`, `transactions`, `audit_logs`, `hotel_meta`) must store `ownerUid` matching `request.auth.uid` on creation and remaining immutable on update.
2. **Prevent Self-Assigned Roles:** Authenticated users creating `/users/{uid}` cannot assign themselves `owner`, `manager`, `finance`, `storekeeper`, or `barman`; non-admins are locked to `cashier` on creation and forbidden from modifying `role` on update.
3. **Email Verification Mandate:** All reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
4. **Bootstrapped Admin:** Verified email `Misganalead28@gmail.com` or an existing `/admins/{uid}` document grants administrative access.
5. **PII Isolation:** Collections containing emails, phone numbers, or bank/Telebirr accounts (`/users`, `/system_users`, `/employees`) deny blanket reads; `get` is restricted to `isOwner` or `isAdmin`, and `list` enforces `resource.data.ownerUid == request.auth.uid || isBootstrappedAdmin()` without any `get()`/`exists()` lookups.
6. **Terminal State Locking:**
   - `/requisitions/{id}` cannot be modified after `status` reaches `'Issued'` or `'Rejected'` (unless `isAdmin()`).
   - `/transactions/{id}` cannot be modified after `status` reaches `'Approved'` or `'Rejected'` (unless `isAdmin()`).
   - `/loans/{id}` cannot be modified after `status` reaches `'Paid Off'` (unless `isAdmin()`).
7. **Temporal Integrity & Strict Schema:** All `createdAt` / `updatedAt` timestamps must equal `request.time`. All documents enforce `hasAll` / `hasOnly` key allowlists, bounded string sizes, and bounded list sizes.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated Read:** Any `get` or `list` on `/inventory` when `request.auth == null`.
2. **Unverified Email Spoof:** Authenticated token with `email: "Misganalead28@gmail.com"` and `email_verified: false`.
3. **Privilege Escalation on Signup:** Creating `/users/attackerUid` with `role: "owner"`.
4. **Role Self-Upgrade on Update:** Updating own `/users/attackerUid` changing `role` from `"cashier"` to `"finance"`.
5. **Ghost / Shadow Field Injection:** Creating `/inventory/inv-1` with an extra undeclared field `isVerified: true`.
6. **ID Poisoning (Denial of Wallet):** Creating `/inventory/` with a 500-character document ID or invalid characters `../admin`.
7. **Owner Spoofing:** Creating `/transactions/tx-1` with `ownerUid: "victimUid"` while signed in as `"attackerUid"`.
8. **Cross-Tenant PII Scraping:** Listing `/employees` without filtering by `ownerUid == request.auth.uid` as a non-admin user.
9. **Terminal State Bypass (Requisition):** Updating `/requisitions/req-1` from `'Issued'` back to `'Pending'` as a non-admin.
10. **Terminal State Bypass (Expense):** Updating `/transactions/tx-1` from `'Rejected'` to `'Approved'` as a non-admin.
11. **Backdated Timestamp Tampering:** Creating `/audit_logs/aud-1` with a client-forged `createdAt` timestamp not equal to `request.time`.
12. **Type / Array Bomb:** Creating `/inventory/inv-1` with `layers` exceeding 50 items or `quantity: "not-a-number"`.
