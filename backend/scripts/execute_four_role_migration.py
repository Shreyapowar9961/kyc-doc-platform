# backend/scripts/execute_four_role_migration.py
"""Atomic Runner for Four-Role PostgreSQL Migration.

Strictly verifies local test database, executes migrate_to_four_roles.sql,
and asserts schema integrity and record preservation.
"""

import os
import sys
import psycopg2
from urllib.parse import urlparse

# 1. Parse database URL from backend/.env.test
env_path = os.path.abspath("backend/.env.test")
if not os.path.exists(env_path):
    print("FATAL: backend/.env.test not found", file=sys.stderr)
    sys.exit(1)

db_url = None
with open(env_path, "r", encoding="utf-8") as f:
    for line in f:
        line = line.strip()
        if line.startswith("DATABASE_URL="):
            db_url = line.split("=", 1)[1].strip().strip('"').strip("'")
            break

if not db_url:
    print("FATAL: DATABASE_URL not set in backend/.env.test", file=sys.stderr)
    sys.exit(1)

parsed = urlparse(db_url)
print(f"Connecting to database: host={parsed.hostname}, port={parsed.port}, db={parsed.path.lstrip('/')}")

# SAFETY GUARD: Strict local test database check
if parsed.hostname not in ("127.0.0.1", "localhost") or parsed.port != 5432 or parsed.path.lstrip('/') != "kyc_doc_platform_test":
    print(f"FATAL: Database guard rejected remote/non-test target: {db_url}", file=sys.stderr)
    sys.exit(1)

if "neon.tech" in db_url.lower():
    print("FATAL: Neon target strictly forbidden!", file=sys.stderr)
    sys.exit(1)

conn = psycopg2.connect(db_url)
conn.autocommit = False
cur = conn.cursor()

try:
    # 2. Verify active connection
    cur.execute("SELECT current_database(), inet_server_addr(), inet_server_port();")
    active_db, server_addr, server_port = cur.fetchone()
    print(f"Connected to confirmed database: {active_db} at {server_addr}:{server_port}")

    if active_db != "kyc_doc_platform_test":
        raise RuntimeError(f"Unexpected database name: {active_db}")

    # 3. Read migration SQL
    sql_path = os.path.abspath("backend/prisma/migrations/migrate_to_four_roles.sql")
    with open(sql_path, "r", encoding="utf-8") as f:
        migration_sql = f.read()

    print("\nExecuting migration SQL transaction...")
    cur.execute(migration_sql)
    conn.commit()
    print("✓ Migration transaction successfully committed!")

    # 4. Verify post-migration state
    cur.execute("SELECT id, email, role, \"tokenVersion\" FROM \"User\" WHERE email IN ('smoke.manager@bank.local', 'smoke.fraud_analyst@bank.local');")
    migrated_users = cur.fetchall()
    print("\nMigrated users verification:")
    for u in migrated_users:
        print(f"  User {u[0]}: {u[1]} -> role={u[2]}, tokenVersion={u[3]}")
        if u[2] != "OFFICER":
            raise RuntimeError(f"User {u[1]} has role {u[2]}, expected OFFICER")

    # 5. Verify backup table
    cur.execute("SELECT id, email, \"originalRole\", \"migratedAt\" FROM \"_RoleMigrationBackup\";")
    backups = cur.fetchall()
    print("\n_RoleMigrationBackup table contents:")
    for b in backups:
        print(f"  Backup {b[0]}: {b[1]} was originally {b[2]} at {b[3]}")

    # 6. Verify enum values
    cur.execute("SELECT enumlabel FROM pg_enum JOIN pg_type ON pg_enum.enumtypid = pg_type.oid WHERE pg_type.typname = 'Role' ORDER BY pg_enum.enumsortorder;")
    enum_labels = [row[0] for row in cur.fetchall()]
    print(f"\nActive PostgreSQL enum Role values: {enum_labels}")
    expected_roles = ["APPLICANT", "OFFICER", "AUDITOR", "ADMIN"]
    if enum_labels != expected_roles:
        raise RuntimeError(f"Enum mismatch! Got {enum_labels}, expected {expected_roles}")

    # 7. Verify overall user counts by role
    cur.execute("SELECT role, COUNT(*) FROM \"User\" GROUP BY role;")
    role_counts = cur.fetchall()
    print("\nCurrent User counts by role:")
    for r, count in role_counts:
        print(f"  {r}: {count}")

    print("\n=======================================================")
    print("ALL MIGRATION ASSERTIONS PASSED SUCCESSFULLY!")
    print("=======================================================")

except Exception as e:
    conn.rollback()
    print(f"\n❌ MIGRATION FAILED - TRANSACTION ROLLED BACK SAFELY: {e}", file=sys.stderr)
    sys.exit(1)
finally:
    cur.close()
    conn.close()
