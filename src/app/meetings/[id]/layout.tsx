import type { ReactNode } from "react";
import styles from "./result.module.css";

export default function MeetingLayout({ children }: { children: ReactNode }) {
  return <div className={styles.shell}>{children}</div>;
}
