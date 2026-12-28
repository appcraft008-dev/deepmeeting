"use client";

import { useI18n } from "@/lib/i18n";
import copy from "@/app/flowCopy.json";
import Link from "next/link";
import { PageFrame, StatusPanel } from "./PageFrame";

export default function NotFound() {
  const ui = copy[useI18n().locale];
  return (
    <PageFrame>
      <StatusPanel icon="home" title={ui.notFound}>
        <p>{ui.moved}</p>
        <Link className="dm-primary" href="/">{ui.back}</Link>
      </StatusPanel>
    </PageFrame>
  );
}
