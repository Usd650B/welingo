import { SandboxCheckoutView } from "../../../../components/SandboxCheckoutView";

export const dynamic = "force-dynamic";

export default async function SandboxPaymentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SandboxCheckoutView paymentId={id} />;
}
