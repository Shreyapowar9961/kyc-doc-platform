with open("frontend/app/officer/page.tsx", "r", encoding="utf-8") as f:
    c = f.read()

c = c.replace(
    '!["OFFICER", "MANAGER", "FRAUD_ANALYST", "ADMIN"].includes(cur.role)',
    '!["OFFICER", "ADMIN"].includes(cur.role)'
)

with open("frontend/app/officer/page.tsx", "w", encoding="utf-8") as f:
    f.write(c)

print("Updated officer/page.tsx to 4 roles!")
