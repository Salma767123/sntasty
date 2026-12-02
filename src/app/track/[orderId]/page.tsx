import { redirect } from "next/navigation";

// Short link used by the WhatsApp order confirmation "Track order" button
export default async function TrackOrderShortLink({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  redirect(`/track?orderId=${encodeURIComponent(orderId)}`);
}
