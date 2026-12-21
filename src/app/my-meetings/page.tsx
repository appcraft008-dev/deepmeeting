import { auth } from "@/auth";
import { PageFrame } from "../PageFrame";
import MeetingsLibrary from "./MeetingsLibrary";

export const metadata = { title: "My Meetings | DeepMeeting" };

export default async function MyMeetingsPage({ searchParams }: { searchParams: Promise<{ save?: string }> }) {
  const session = await auth();
  const { save } = await searchParams;

  return (
    <PageFrame wide>
      <MeetingsLibrary timeZone={session?.user?.timeZone ?? undefined} owner={session?.user?.id} email={session?.user?.email} signedIn={!!session?.user?.emailVerified} openSave={save === "1"} />
    </PageFrame>
  );
}
