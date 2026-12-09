import { redirect } from "next/navigation";
import { PortalShell } from "@/components/layout/PortalShell";
import { PaymentsAdminClient } from "@/components/admin/PaymentsAdminClient";
import { hasPermission } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Payments & Receipts" };

export default async function AdminPaymentsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/payments");
  if (!hasPermission(user, "payments.verify")) redirect("/portal");

  const payments = await prisma.payment.findMany({
    include: { user: { select: { name: true, email: true } } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 150,
  });

  const isStaff = user.role === "STAFF";
  const shellSection = isStaff ? "staff" : "admin";

  return (
    <PortalShell
      section={shellSection}
      role={user.role}
      title="Payments, Verification & Refunds"
      subtitle="Verify offline counter receipts, inspect Razorpay/sandbox transaction references, view printable receipts, and process audited Owner refunds."
    >
      <PaymentsAdminClient
        canRefund={hasPermission(user, "payments.refund")}
        canExport={hasPermission(user, "reports.financial")}
        payments={payments.map((p) => ({
          id: p.id,
          receiptNumber: p.receiptNumber,
          purpose: p.purpose,
          method: p.method,
          provider: p.provider,
          providerOrderId: p.providerOrderId,
          providerPaymentId: p.providerPaymentId,
          amountPaise: p.amountPaise,
          status: p.status,
          offlineReference: p.offlineReference,
          refundMethod: p.refundMethod,
          refundReference: p.refundReference,
          refundReason: p.refundReason,
          createdAt: p.createdAt.toISOString(),
          verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
          user: {
            name: p.user.name,
            email: isStaff ? "" : p.user.email,
          },
        }))}
      />
    </PortalShell>
  );
}
