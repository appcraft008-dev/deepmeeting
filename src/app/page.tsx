import Home from "./Home";
import { meetingPaymentsEnabled } from "@/lib/meetingPayments";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return <Home paymentsEnabled={meetingPaymentsEnabled()} />;
}
