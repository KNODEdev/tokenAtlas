import type { ReactNode } from "react";
import { ChartExportOffered } from "../../components/ChartExport";
import { GhostButton } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import "./Simple.css";

/** What App gives every simple page: where its head pins and how to open the same page in the advanced view. */
export interface SimplePageShell { title: string; top: number; onMore: () => void }

/** One simple page: its title and "More analyses" in the pinned head, then the answer and what it rests on. */
export function SimplePage({ title, top, controls, onMore, children }: SimplePageShell & { controls?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  return <>
    <div className="screen-head" style={{ top }}>
      <div className="screen-head-title"><h1>{title}</h1></div>
      <div className="screen-head-controls">{controls}
        <GhostButton onClick={onMore} title={t("Opens this page in the advanced view", "Otwiera tę stronę w widoku zaawansowanym")}>{t("More analyses ›", "Więcej analiz ›")}</GhostButton></div>
    </div>
    <ChartExportOffered.Provider value={false}><div className="simple-page">{children}</div></ChartExportOffered.Provider>
  </>;
}

/** The page's conclusion in one sentence, with one line of detail. */
export function Claim({ title, detail, help, action }: { title: ReactNode; detail?: ReactNode; help?: ReactNode; action?: ReactNode }) {
  return <div className="simple-claim">
    <div className="simple-claim-head"><h2>{title}</h2>{help}{action && <span className="simple-claim-action">{action}</span>}</div>
    {detail && <p>{detail}</p>}
  </div>;
}
