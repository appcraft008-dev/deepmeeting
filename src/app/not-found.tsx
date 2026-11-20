import Link from "next/link";
import { PageFrame, StatusPanel } from "./PageFrame";

export default function NotFound() {
  return (
    <PageFrame>
      <StatusPanel title="Page not found">
        <p>The page you’re looking for may have moved.</p>
        <Link className="dm-primary" href="/">Back to home</Link>
      </StatusPanel>
    </PageFrame>
  );
}
