import Link from "next/link";
import { PageFrame, StatusPanel } from "../../PageFrame";

export default function VerifyRequest() {
  return (
    <PageFrame>
      <StatusPanel title="Check your email">
        <p>Open the sign-in link sent to your email address to access your meetings.</p>
        <Link className="dm-button" href="/signin">Back to sign in</Link>
      </StatusPanel>
    </PageFrame>
  );
}
