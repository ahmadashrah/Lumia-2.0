import Link from "next/link";
import { requireCeoPage } from "@/lib/server/guards";
import { listUsers } from "@/modules/platform/users/service";
import { Badge, Card, PageHeader, StatusBadge } from "@/components/ui";
import { CreateUserForm } from "./create-user-form";

export const metadata = { title: "Users & permissions" };

export default async function UsersPage() {
  await requireCeoPage();
  const users = await listUsers();
  return (
    <>
      <PageHeader eyebrow="CEO Administration" title="Users & permissions" subtitle="Accounts start with no access. Only the CEO grants permissions." />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card title={`Accounts (${users.length})`} padded={false}>
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr><th>Name</th><th>Role</th><th>Status</th><th>MFA</th><th className="text-end">Permissions</th></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <Link href={`/admin/users/${u.id}`} className="font-medium text-navy-900 hover:underline dark:text-sky-300">{u.name}</Link>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td><Badge>{u.role.replace("_", "-")}</Badge></td>
                    <td><StatusBadge status={u.status} /></td>
                    <td>{u.mfaEnabled ? <Badge tone="green">Enrolled</Badge> : <Badge tone="gray">Not enrolled</Badge>}</td>
                    <td className="text-end num">{u.role === "CEO" ? "All" : u.permissions.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card title="Create account">
          <CreateUserForm />
        </Card>
      </div>
    </>
  );
}
