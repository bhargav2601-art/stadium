import { redirect } from "next/navigation";
import { ContentAdminClient } from "@/components/admin/ContentAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";
import { getSettings } from "@/server/settings";

export const metadata = { title: "Website Content Management" };

export default async function AdminContentPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/content");
  if (!can(user.role, "content.manage")) redirect("/admin");

  const [settings, facilities] = await Promise.all([
    getSettings(),
    prisma.facility.findMany({ orderBy: { kind: "asc" } }),
  ]);

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Website Content Management"
      subtitle="Owner-only tools to manage homepage announcement banners, hero imagery, stadium contact details, operating hours, social links, and facility descriptions."
    >
      <ContentAdminClient
        settings={settings}
        facilities={facilities.map((f) => ({
          id: f.id,
          kind: f.kind,
          name: f.name,
          summary: f.summary,
          description: f.description,
          imageUrl: f.imageUrl ?? "",
        }))}
      />
    </PortalShell>
  );
}
