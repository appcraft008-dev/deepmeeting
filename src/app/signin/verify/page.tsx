"use client";

import { useI18n } from "@/lib/i18n";
import copy from "@/app/flowCopy.json";
import Link from "next/link";
import { PageFrame, StatusPanel } from "../../PageFrame";

export default function VerifyRequest() {
  const ui = copy[useI18n().locale];
  return (
    <PageFrame>
      <StatusPanel icon="mail" title={ui.checkEmail}>
        <p>{ui.openEmail}</p>
        <Link className="dm-button" href="/signin">{ui.backSignIn}</Link>
      </StatusPanel>
    </PageFrame>
  );
}
