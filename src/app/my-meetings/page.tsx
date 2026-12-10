import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { PageFrame } from "../PageFrame";
import MeetingsLibrary from "./MeetingsLibrary";

export const metadata = { title: "My Meetings | DeepMeeting" };

export default async function MyMeetingsPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin?callbackUrl=%2Fmy-meetings");

  return (
    <PageFrame wide>
      <MeetingsLibrary email={session.user.email} />
    </PageFrame>
  );
}
