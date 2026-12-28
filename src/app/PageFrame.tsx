import Link from "next/link";
import Icon from "./LibraryIcon";
import type { ReactNode } from "react";

export function WaveMark() {
  return <span aria-hidden="true" className="dm-mark" />;
}

export function Brand() {
  return <Link href="/" className="dm-brand"><WaveMark /> DeepMeeting</Link>;
}

export function PageFrame({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="dm-page">
      <header className="dm-header">
        <div className="dm-container"><Brand /></div>
      </header>
      <main className={wide ? "dm-container dm-workspace" : "dm-centered"}>
        {children}
      </main>
    </div>
  );
}

export function StatusPanel({ title, icon, children }: { title: string; icon?: "mail" | "clock" | "home" | "card"; children?: ReactNode }) {
  return (
    <section className="dm-status">
      {icon && <span className="dm-state-icon"><Icon name={icon} /></span>}
      <h1>{title}</h1>
      {children}
    </section>
  );
}
