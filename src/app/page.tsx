import { headers } from "next/headers";
import { defaultGrant, enrollmentEnabled } from "@/lib/accountEntitlements";
import { singleProPrice } from "@/lib/billing";
import Home from "./Home";
import { meetingPaymentsEnabled, previewDurationSeconds } from "@/lib/meetingPayments";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const agent = (await headers()).get("user-agent") || "";
  const androidChromium = /\bAndroid\b.*\b(?:Chrome|Chromium)\//i.test(agent);
  // Chromium on Android treats this generic type as a file-browser request without capture shortcuts.
  const uploadAccept = androidChromium ? "application/octet-stream" : "audio/*,.webm,.m4a,.mp3,.wav,.ogg";
  return <Home grant={enrollmentEnabled() ? {...defaultGrant, cents: singleProPrice()} : null} previewSeconds={meetingPaymentsEnabled() ? previewDurationSeconds() : null} uploadAccept={uploadAccept} />;
}
