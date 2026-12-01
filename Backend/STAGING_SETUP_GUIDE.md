# EVERMORE Staging Database & Environment Configuration Guide

This guide details the procedure for setting up an isolated MongoDB Atlas Staging environment for EVERMORE, provisioning least-privilege database users, configuring network security, verifying ACID replica-set transactions, and ensuring data recovery capabilities without risking production data.

---

## 1. MongoDB Atlas Cluster Provisioning

EVERMORE uses MongoDB multi-document ACID transactions for order creation, stock deductions, and cancellation. **Transactions require a replica set.** MongoDB Atlas clusters (including M0 Free Tier, M2/M5 Shared, and M10+ Dedicated) are deployed as 3-node replica sets by default.

### Step 1.1: Create Staging Cluster
1. Sign in to your [MongoDB Atlas Console](https://cloud.mongodb.com/).
2. Select your Project (or create a dedicated `EVERMORE-Staging` project).
3. Click **Create** to deploy a database cluster.
4. Select the deployment tier:
   - For initial Staging / QA testing: **M0 Free** or **M2/M5 Shared**.
   - For high-load staging & performance testing: **M10 Dedicated**.
5. Choose a Cloud Provider and Region matching your backend staging host (e.g., AWS `us-east-1` or `ap-southeast-1`).
6. Name the cluster: `evermore-staging-cluster`.
7. Click **Create Deployment**.

---

## 2. Least-Privilege Database User Provisioning

Never use an administrative or shared cluster-wide superuser. Create a dedicated database user scoped exclusively to the staging database (`evermore_staging`).

### Step 2.1: Add Database User
1. In the Atlas sidebar, navigate to **Security** -> **Database Access**.
2. Click **Add New Database User**.
3. Authentication Method: **Password**.
4. Set Username: `evermore_staging_app`.
5. Generate a cryptographically secure password (minimum 24 characters with alphanumeric and symbols).
6. Under **Database User Privileges**:
   - Change from *Read and write to any database* to **Specific Privileges**.
   - Role: `readWrite`.
   - Database: `evermore_staging`.
7. Under **Restrictions** (Optional/Recommended for Dedicated): Restrict user access to staging server IPs.
8. Click **Add User**.

---

## 3. Network Access & IP Whitelisting

Atlas blocks all external traffic by default.

### Step 3.1: Configure IP Access List
1. In the Atlas sidebar, navigate to **Security** -> **Network Access**.
2. Click **Add IP Address**.
3. Choose the appropriate access mode:
   - **For staging server deployments:** Enter the static public IP or CIDR block of your staging server / CI/CD runner (e.g. `203.0.113.45/32`).
   - **For local development against staging:** Click **Add Current IP Address** to whitelist your development workstation.
   - *Security Note:* Avoid using `0.0.0.0/0` (Allow Access from Anywhere) whenever possible. If required temporarily during initial staging verification, delete the rule immediately afterward.
4. Click **Confirm**.

---

## 4. Connection String Assembly

1. Navigate to **Deployments** -> **Database**.
2. Click **Connect** next to `evermore-staging-cluster`.
3. Choose **Drivers** (Node.js, Version 5.5 or later).
4. Copy the connection string format:
   ```text
   mongodb+srv://evermore_staging_app:<password>@evermore-staging-cluster.xxxxx.mongodb.net/evermore_staging?retryWrites=true&w=majority
   ```
5. Ensure:
   - The path specifies `/evermore_staging` (do NOT leave it blank or default to `test`).
   - The query parameters include `retryWrites=true&w=majority` to ensure transaction write concern safety.

---

## 5. Local Staging Environment Configuration

1. In `Backend/`, copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Populate the environment variables:
   ```env
   PORT=5000
   NODE_ENV=staging
   MONGO_URI=mongodb+srv://evermore_staging_app:YOUR_ACTUAL_PASSWORD@evermore-staging-cluster.xxxxx.mongodb.net/evermore_staging?retryWrites=true&w=majority
   JWT_SECRET=YOUR_32_CHAR_CRYPTOGRAPHIC_RANDOM_SECRET
   CORS_ORIGIN=http://localhost:5173,https://staging.theevermore.com
   ALLOW_SEED_OVERWRITE=false
   ADMIN_EMAIL=admin_staging@theevermore.com
   ADMIN_INITIAL_PASSWORD=YOUR_STRONG_INITIAL_PASSWORD
   ```
3. Verify that `.env` is ignored by Git:
   ```bash
   git status
   # Backend/.env MUST NOT appear in untracked files
   ```

---

## 6. Safe Staging Verification (Without Touching Production)

EVERMORE provides an automated, non-destructive staging database verifier that:
- Tests DNS resolution and replica set connection.
- Pings the database server.
- Verifies that the topology supports ACID transactions (`ReplicaSetWithPrimary`).
- Compiles and checks compound schema indexes on `users`, `products`, `orders`, `inquiries`, and `newsletters`.
- Performs a test transaction write and executes an atomic rollback canary test to guarantee transactional capability without leaving orphaned data.

Run the verifier:
```bash
node utils/verifyStagingConnection.js
```

Expected output:
```json
{
  "timestamp": "2026-10-18T...",
  "connection": { "passed": true, "host": "...", "database": "evermore_staging" },
  "ping": { "passed": true },
  "replicaSet": { "passed": true, "type": "ReplicaSetWithPrimary" },
  "indexes": { "passed": true, "collections": { "users": [...], "products": [...] } },
  "transactions": { "passed": true }
}
```

---

## 7. Non-Destructive Seed Safeguards

**DO NOT run destructive seed scripts.**

The EVERMORE seed script has built-in guards:
- `ALLOW_SEED_OVERWRITE=false` strictly forbids overwriting products if catalog entries exist.
- Orders and customer payment history are NEVER deleted, even during a seed.
- If initial baseline catalog seeding is needed on a fresh staging database, run:
  ```bash
  node seed/seed.js
  ```
  This will insert standard catalog items ONLY if the collection is empty, and provision the initial administrator account securely using `ADMIN_INITIAL_PASSWORD`.

---

## 8. Backup & Disaster Recovery Requirements

For Staging and Production environments:
1. **Continuous Cloud Backups:**
   - In Atlas, enable **Cloud Backup** under cluster settings.
   - Retain daily snapshots for 7 days in staging (30 days in production).
2. **Point-in-Time Recovery (PITR):**
   - For dedicated clusters (M10+), enable Continuous Cloud Backup with Point-in-Time Restore (1-minute granularity) to roll back any accidental data corruption.
3. **Manual Snapshot Before Deployments:**
   - Before applying schema migrations or major seed operations, take an on-demand snapshot via Atlas Console: **Backup** -> **Take Snapshot**.
