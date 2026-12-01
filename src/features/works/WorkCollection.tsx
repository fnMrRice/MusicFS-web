import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { ContentType, Work, WorksApi } from "../../api/works";
import { ContextMenu } from "../../components/ContextMenu";
import { IconButton } from "../../components/ui";
import { tr } from "../../i18n";
import { WorkCover } from "./WorkCover";
import { WorkSearchDialog } from "../scrapers/WorkScraping";
import { WorkEditor } from "./WorkEditor";
import { DeleteWorkDialog } from "./WorkRemoval";
import "./work-collection.css";

export type WorkView = "masonry" | "list" | "cards";

export function WorkCollection({ items, type, mode, detailPath, api, refresh }: {
  items: Work[]; type: ContentType; mode: WorkView; detailPath: (id: string) => string;
  api: WorksApi; refresh: () => void;
}) {
  const navigate = useNavigate();
  const [menu, setMenu] = useState<{ work: Work; origin: HTMLElement; x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<{ work: Work; action: "edit" | "search" | "delete" } | null>(null);

  function openMenu(work: Work, origin: HTMLElement) {
    const { left, bottom } = origin.getBoundingClientRect();
    setMenu({ work, origin, x: left, y: bottom });
  }
  function menuEvents(work: Work) {
    return {
      onContextMenu(event: MouseEvent<HTMLElement>) {
        event.preventDefault();
        const origin = event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
        setMenu({ work, origin, x: event.clientX, y: event.clientY });
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        openMenu(work, event.target as HTMLElement);
      },
    };
  }
  return <>
    {items.length > 0 && <ul role="list" className="work-collection" data-view={mode}>
      {items.map(work => <li key={work.workId} {...menuEvents(work)}>
        <Link className="work-entry" to={detailPath(work.workId)} aria-label={work.title}>
          <WorkCover work={work} icon={type.library?.icon ?? "album"} />
          <div className="work-entry-text">
            <h3>{work.title}</h3>
            {mode === "list" && work.credits.length > 0 && <p>{work.credits.slice(0, 3).map(credit => {
              const role = type.creditRoles.find(item => item.id === credit.role)?.name ?? credit.role;
              return `${role} ${credit.name}`;
            }).join(" · ")}</p>}
          </div>
        </Link>
        <IconButton icon="more" label={tr("{0} 的更多操作", { 0: work.title })} aria-haspopup="menu"
          aria-expanded={menu?.work.workId === work.workId} onClick={event => openMenu(work, event.currentTarget)} />
      </li>)}
    </ul>}
    {menu && <ContextMenu x={menu.x} y={menu.y} origin={menu.origin} label={menu.work.title} close={() => setMenu(null)}
      actions={[
        { label: tr("查看详情"), icon: "album", run: () => navigate(detailPath(menu.work.workId)) },
        { label: tr("编辑作品资料"), icon: "settings", run: () => setDialog({ work: menu.work, action: "edit" }) },
        { label: tr("搜索在线资料"), icon: "search", run: () => setDialog({ work: menu.work, action: "search" }) },
        { label: tr("删除作品"), icon: "trash", run: () => setDialog({ work: menu.work, action: "delete" }) },
      ]} />}
    {dialog?.action === "edit" && <WorkEditor work={dialog.work} type={type} api={api}
      close={() => setDialog(null)} refresh={refresh} saved={() => { setDialog(null); refresh(); }} />}
    {dialog?.action === "search" && <WorkSearchDialog work={dialog.work} close={() => setDialog(null)} refresh={refresh} />}
    {dialog?.action === "delete" && <DeleteWorkDialog work={dialog.work} api={api}
      close={() => setDialog(null)} done={() => { setDialog(null); refresh(); }} />}
  </>;
}
