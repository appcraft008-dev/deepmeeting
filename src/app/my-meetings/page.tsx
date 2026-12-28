import { auth } from "@/auth";
import MeetingsLibrary from "./MeetingsLibrary";

export const metadata = { title: "My Meetings | DeepMeeting" };

export default async function MyMeetingsPage({ searchParams }: { searchParams: Promise<{ save?: string; folder?: string; newFolder?: string }> }) {
  const session = await auth();
  const { save, folder, newFolder } = await searchParams;

  return <MeetingsLibrary key={JSON.stringify([session?.user?.id,folder,newFolder])}
    timeZone={session?.user?.timeZone ?? undefined} owner={session?.user?.id} name={session?.user?.name}
    email={session?.user?.email} signedIn={!!session?.user?.emailVerified} openSave={save === "1"}
    initialFolder={folder ?? ""} newFolder={newFolder === "1"} />;
}
