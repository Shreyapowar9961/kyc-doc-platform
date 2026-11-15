with open("frontend/components/Header.tsx", "r", encoding="utf-8") as f:
    c = f.read()

c = c.replace(
    'const isStaff = user && ["OFFICER", "MANAGER", "FRAUD_ANALYST", "ADMIN"].includes(user.role);',
    'const isStaff = user && ["OFFICER", "ADMIN"].includes(user.role);'
)

old_colors = """  const roleColors: Record<string, string> = {
    APPLICANT: "bg-blue-900/60 text-blue-200 border-blue-700",
    OFFICER: "bg-emerald-900/60 text-emerald-200 border-emerald-700",
    MANAGER: "bg-purple-900/60 text-purple-200 border-purple-700",
    FRAUD_ANALYST: "bg-amber-900/60 text-amber-200 border-amber-700",
    AUDITOR: "bg-cyan-900/60 text-cyan-200 border-cyan-700",
    ADMIN: "bg-rose-900/60 text-rose-200 border-rose-700",
  };"""

new_colors = """  const roleColors: Record<string, string> = {
    APPLICANT: "bg-blue-900/60 text-blue-200 border-blue-700",
    OFFICER: "bg-emerald-900/60 text-emerald-200 border-emerald-700",
    AUDITOR: "bg-cyan-900/60 text-cyan-200 border-cyan-700",
    ADMIN: "bg-rose-900/60 text-rose-200 border-rose-700",
  };
  const roleDisplayNames: Record<string, string> = {
    APPLICANT: "Applicant",
    OFFICER: "Verification Officer",
    AUDITOR: "Compliance Auditor",
    ADMIN: "Platform Admin",
  };"""

c = c.replace(old_colors.replace("\n", "\r\n"), new_colors.replace("\n", "\r\n"))
c = c.replace(old_colors, new_colors)

old_badge = "{user.role}"
new_badge = "{roleDisplayNames[user.role] || user.role}"
c = c.replace(old_badge, new_badge)

with open("frontend/components/Header.tsx", "w", encoding="utf-8") as f:
    f.write(c)

print("Header successfully updated with 4 roles and Verification Officer display name!")
