# NPCI and RBI Directives — Digital Payment Systems and Electronic Banking
Issuing Authority: National Payments Corporation of India (NPCI) and Reserve Bank of India (RBI)
Official Source URL: https://www.npci.org.in/product/upi
Effective Date: 2016-04-11 (Updated through 2024 directives)

## Section 1 — Payment and Settlement Systems Architecture
Retail and wholesale digital fund transfers in India are governed under the Payment and Settlement Systems Act, 2007 (PSSA). The Reserve Bank of India regulates systemic payment networks, while the National Payments Corporation of India (NPCI) operates authorized retail payment infrastructure including UPI, IMPS, NACH, and RuPay card switching networks.

## Section 2 — Unified Payments Interface (UPI) System Architecture
The Unified Payments Interface (UPI) is a real-time, 24x7 instant interbank mobile payment architecture built on the Immediate Payment Service (IMPS) rail:
1. Virtual Payment Address (VPA): UPI enables users to send and receive funds using a financial alias or UPI ID (e.g., username@bank) without exposing core bank account numbers or IFSC codes.
2. Two-Factor Authentication (2FA): Every debit transaction requires two-factor authentication: possession of the registered mobile device and knowledge of the confidential 4-digit or 6-digit numeric UPI PIN.
3. QR Code Interoperability: Bharat QR and interoperable UPI QR codes allow point-of-sale consumer-to-merchant (P2M) settlement.
4. Transaction Ceilings: Standard peer-to-peer (P2P) and general retail peer-to-merchant (P2M) UPI transactions are capped at Rs. 1,00,000 per day by NPCI, with higher limits (up to Rs. 5,00,000) permitted for capital markets, tax payments, hospitals, and educational institutions.

## Section 3 — National Electronic Funds Transfer (NEFT) System
The National Electronic Funds Transfer (NEFT) system is an electronic fund transfer facility maintained and operated directly by the Reserve Bank of India:
1. Availability: Operates 24x7x365 including weekends and public holidays.
2. Settlement Mechanism: Transactions are processed and settled in continuous half-hourly batches across 48 settlement cycles daily through DNS (Deferred Net Settlement).
3. Transaction Limits: There is no statutory minimum or maximum limit on the amount of funds that can be transferred via NEFT, making it suitable for both small retail and medium corporate transfers.
4. Tariff: In accordance with RBI directives, banks cannot levy charges on savings bank account holders for NEFT transactions initiated through digital channels (internet banking or mobile banking).

## Section 4 — Real Time Gross Settlement (RTGS) System
The Real Time Gross Settlement (RTGS) system is a high-value gross electronic fund transfer facility operated directly by the Reserve Bank of India:
1. Real-Time Gross Processing: Fund transfers are settled individually on an immediate transaction-by-transaction basis (Gross Settlement) across RBI books without deferred batch netting.
2. Minimum Amount Threshold: RTGS is strictly intended for large-value payments. The minimum transaction amount per RTGS instruction is Rs. 2,00,000 (Rupees Two Lakh). There is no statutory upper limit.
3. Availability and Finality: Available 24x7x365. Transactions are irrevocable and final once settled in RBI central accounts.

## Section 5 — Immediate Payment Service (IMPS)
The Immediate Payment Service (IMPS) is an instant, multi-channel electronic fund transfer service managed by NPCI:
1. Instant Interbank Transfer: Credits the beneficiary account in near real-time within seconds.
2. Routing Identifiers: Transfers can be initiated using the beneficiary's Mobile Number + Mobile Money Identifier (MMID) or through Account Number + IFSC.
3. Limit: NPCI sets the per-transaction limit for IMPS transfers up to Rs. 5,00,000 for retail internet and mobile banking.

## Section 6 — Digital Banking Security Controls and SIM Binding
Under the RBI Master Direction on Digital Payment Security Controls:
1. Multi-Factor Authentication: All digital payment instructions initiated over public networks must mandate Additional Factor of Authentication (AFA/2FA), combining something the user knows (PIN, password) and something the user has (OTP, registered device token).
2. Device and SIM Binding: Banking and payment mobile apps must enforce mandatory SIM binding. During activation, the app validates that the active SIM card belongs to the phone number registered in core banking records, rejecting operation if the SIM is swapped or used in an unauthorized virtual environment.
3. Dynamic OTP Controls: SMS OTPs for financial transactions must be time-bound (typically valid for 3 to 10 minutes) and cryptographically linked to the specific transaction amount and beneficiary.
