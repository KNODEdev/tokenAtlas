import { DataTable, GhostButton, TableRow } from "./ui";
import type { SubscriptionVisibility } from "../lib/subscription-visibility";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useI18n } from "../lib/i18n";
import "./CodexColumnsDrawer.css";
import "./SubscriptionRailSettings.css";

export type RailSettingsGroup = {
  key: string;
  vendor: string;
  label: string;
  accounts: { key: string; label: string; source: string; active: boolean; plan: string | null }[];
};

export function SubscriptionRailSettings({ groups, move, onClose, visibility }: {
  groups: RailSettingsGroup[];
  move: (keys: string[], index: number, delta: number) => void;
  onClose: () => void;
  visibility: SubscriptionVisibility;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const dragging = useRef<{ key: string; keys: string[] } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dropProps = (key: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragging.current?.keys.includes(key)) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setDropTarget(key);
    },
    onDrop: (event: DragEvent) => {
      const drag = dragging.current;
      if (!drag?.keys.includes(key)) return;
      event.preventDefault(); event.stopPropagation();
      move(drag.keys, drag.keys.indexOf(drag.key), drag.keys.indexOf(key) - drag.keys.indexOf(drag.key));
      dragging.current = null; setDropTarget(null);
    },
  });
  const handle = (key: string, keys: string[], label: string) => <button type="button" draggable
    data-drag-handle={key} aria-label={`${t("Drag", "Przeciągnij")}: ${label}`}
    title={t("Drag to reorder; use the arrows for keyboard control", "Przeciągnij, aby zmienić kolejność; klawiaturą użyj strzałek")}
    className="codex-column-option__handle"
    onDragStart={event => { dragging.current = { key, keys }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", key); }}
    onDragEnd={() => { dragging.current = null; setDropTarget(null); }}>⠿</button>;
  const inactive = groups.flatMap(group => group.accounts.filter(a => !a.active).map(a => a.key));
  const checkbox = (key: string, label: string, checked: boolean, toggle: () => void, disabled = false) =>
    <input type="checkbox" checked={checked} disabled={disabled}
    data-visibility={key} aria-label={`${t("Show", "Pokaż")}: ${label}`}
    onChange={toggle} title={disabled ? t("Show the provider first", "Najpierw pokaż dostawcę")
      : t("Show in the subscription panel and list", "Pokaż w panelu i na liście subskrypcji")} />;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const controls = (keys: string[], index: number, label: string) => <span style={{ display: "flex", gap: 6 }}>
    {[-1, 1].map(delta => <button type="button" key={delta}
      disabled={index + delta < 0 || index + delta >= keys.length}
      aria-label={`${delta < 0 ? t("Move up", "Przesuń w górę") : t("Move down", "Przesuń w dół")}: ${label}`}
      onClick={() => move(keys, index, delta)} className="codex-column-option__handle">
      {delta < 0 ? "↑" : "↓"}
    </button>)}
  </span>;
  return <dialog ref={dialog} className="codex-columns-drawer subscription-rail-settings"
    aria-labelledby="rail-settings-title" onCancel={onClose} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}>
    <header className="codex-columns-drawer__header">
      <h2 id="rail-settings-title">{t("Subscription settings", "Ustawienia subskrypcji")}</h2>
      <button type="button" onClick={onClose} aria-label={t("Close subscription settings", "Zamknij ustawienia subskrypcji")}>✕</button>
    </header>
    <div className="codex-columns-drawer__body">
      <p>{t("Check the accounts to show in the panel and subscription list. Drag or use the arrows to reorder. This browser remembers your choices. Totals and history stay unchanged.",
        "Zaznacz konta, które chcesz widzieć w panelu i na liście subskrypcji. Zmień kolejność, przeciągając wiersze lub używając strzałek. Przeglądarka zapamięta wybór. Sumy i historia pozostaną bez zmian.")}</p>
      {inactive.length > 0 && <div className="ui-toolbar subscription-rail-settings__inactive">
        <strong>{t("Inactive accounts", "Nieaktywne konta")} · {inactive.length}</strong>
        <GhostButton onClick={() => visibility.setInactive(inactive, true)}>{t("Show all", "Pokaż wszystkie")}</GhostButton>
        <GhostButton onClick={() => visibility.setInactive(inactive, false)}>{t("Hide all", "Ukryj wszystkie")}</GhostButton>
      </div>}
      <div className="subscription-rail-settings__scroll">
      <DataTable tableId="SubscriptionRailSettings:0" className="subscription-rail-settings__table" aria-label={t("Subscriptions visibility and order", "Widoczność i kolejność subskrypcji")}>
        <thead><TableRow header>
          <th data-column-id="c0" scope="col" aria-label={t("Drag", "Przeciągnij")}></th>
          <th data-column-id="c1" scope="col">{t("Show", "Pokaż")}</th>
          <th data-column-id="c2" scope="col">{t("Account", "Konto")}</th>
          <th data-column-id="c3" scope="col" title={t("× is relative to the provider's base plan. ×? means the variant is unknown.",
            "× oznacza mnożnik względem bazowego planu dostawcy. ×? oznacza nieznany wariant.")}>{t("Plan", "Plan")}</th>
          <th data-column-id="c4" scope="col">{t("Source", "Źródło")}</th>
          <th data-column-id="c5" scope="col">{t("Order", "Kolejność")}</th>
        </TableRow></thead>
      {groups.map((group, groupIndex) => <tbody key={group.key}>
        <TableRow {...dropProps(group.key)} data-drop-row={group.key} data-drop-target={dropTarget === group.key || undefined} className="subscription-rail-settings__provider">
          <td>{handle(group.key, groups.map(item => item.key), group.label)}</td>
          <td>{checkbox(group.key, group.label, !visibility.isHidden(group.key), () => visibility.toggleGroup(group.key))}</td>
          <th scope="rowgroup" colSpan={3}>{group.label}</th>
          <td>{controls(groups.map(item => item.key), groupIndex, group.label)}</td>
        </TableRow>
        {group.accounts.map(account => {
          const peers = group.accounts.filter(item => item.active === account.active);
          return <TableRow key={account.key} {...dropProps(account.key)} data-drop-row={account.key} data-drop-target={dropTarget === account.key || undefined}>
            <td>{handle(account.key, peers.map(item => item.key), account.label)}</td>
            <td>{checkbox(account.key, account.label, visibility.visible(account.key, group.vendor, account.active),
              () => visibility.toggleAccount(account.key, group.vendor, account.active), visibility.isHidden(group.key))}</td>
            <th scope="row" className="mono">{account.label}{!account.active && <span className="subscription-rail-settings__archived"> · {t("Inactive", "Nieaktywne")}</span>}
              {(visibility.isHidden(account.key) || visibility.isPinned(account.key)) && <button type="button" className="ui-link-button subscription-rail-settings__reset"
                aria-label={t("Restore automatic visibility", "Przywróć automatyczną widoczność") + " · " + account.label}
                title={t("Restore automatic visibility", "Przywróć automatyczną widoczność")} onClick={() => visibility.reset(account.key)}>↺</button>}
            </th>
            <td className="mono">{account.plan ?? "—"}</td>
            <td className="mono subscription-rail-settings__source" title={account.source}>{account.source}</td>
            <td>{controls(peers.map(item => item.key), peers.findIndex(item => item.key === account.key), account.label)}</td>
          </TableRow>;
        })}
      </tbody>)}
      </DataTable>
      </div>
    </div>
  </dialog>;
}
