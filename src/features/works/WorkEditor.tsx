import { useLayoutEffect, useRef, useState } from "react";
import { ApiError, errorMessage, randomRequestId } from "../../api/client";
import { albumDiscError } from "../../api/album-discs";
import { WorkPackagesApi, type CDDirectoryInfo, type PackageLocation } from "../../api/work-packages";
import type { ContentType, Work, WorkFields, WorkInput, WorksApi } from "../../api/works";
import { useServices } from "../../app/services";
import { Modal } from "../../components/Modal";
import { ErrorNotice } from "../../components/ui";
import { tr, useLocale } from "../../i18n";
import { WorkMetadataFields } from "./WorkMetadataFields";
import { createWorkLabel } from "./navigation";
import { CDDraftLocation } from "./CDDraftLocation";
import { CDAlbumCoverInput } from "./CDAlbumCoverInput";
import { CDAlbumSearch } from "./CDAlbumSearch";
import { CDDiscEditor } from "./CDDiscEditor";

export function WorkEditor({ api, type, work, close, saved, refresh }: {
  api: WorksApi; type: ContentType; work?: Work;
  close: () => void; saved: (work: Work) => void; refresh?: () => void;
}) {
  useLocale();
  const services = useServices();
  const cdDraft = !work && type.id === "cd_album";
  const [searchOpen, setSearchOpen] = useState(false);
  const [location, setLocation] = useState<PackageLocation | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [readingCover, setReadingCover] = useState(false);
  const inspected = useRef<CDDirectoryInfo | null>(null);
  const packageImport = useRef<{ work: Work; location: PackageLocation; key: string; previewId?: string } | null>(null);
  const [data, setData] = useState<WorkInput>(() => work ? {
    contentType: work.contentType, title: work.title, description: work.description, discs: work.discs,
    credits: work.credits, externalIds: work.externalIds, tags: work.tags, showInTrackList: work.showInTrackList,
  } : { contentType: type.id, title: "", description: "", credits: [], externalIds: [], tags: [], showInTrackList: false });
  const [tagText, setTagText] = useState(work?.tags.join("\n") ?? "");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const key = useRef<string | null>(null);
  const pending = useRef<{ key: string; work?: Work; fields: WorkFields; input: WorkInput; location: PackageLocation | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const update = (patch: Partial<WorkInput>) => {
    key.current = null;
    pending.current = null;
    setError(null);
    setData((previous) => ({ ...previous, ...patch }));
  };
  const save = async () => {
    if (busyRef.current || conflict || inspecting || readingCover) return;
    const tags = [...new Set(tagText.split(/\r?\n/).map((tag) => tag.trim()).filter(Boolean))];
    if (tags.length > 64 || tags.some((tag) => [...tag].length > 64)) {
      setError(tr("最多填写 64 个标签，每个标签不超过 64 个字符。"));
      return;
    }
    if (!data.title.trim() || [...data.title].length > 256 || [...data.description].length > 16384 || data.credits.some((credit) => !credit.name.trim()) ||
      data.externalIds.some((external) => !external.value.trim())) {
      setError(tr("请完整填写标题、署名和编号。"));
      return;
    }
    const discError = data.discs && albumDiscError(data.discs);
    if (discError) {
      if (discError === "metadata") setError(tr("请填写曲名，并为同一张碟的每首曲目设置不同的曲号。"));
      else {
        const messages = {
          duplicate: "第 {0} 碟第 {1} 曲的音频路径已被其他曲目使用。",
          path: "第 {0} 碟第 {1} 曲的音频路径无效。请用 / 分隔副本内的相对路径，最长 4096 字节。",
          cue: "第 {0} 碟第 {1} 曲的 CUE 分段无效。请确认音频路径和起止帧。",
          overlap: "第 {0} 碟第 {1} 曲与同一音频的其他分段重叠。",
        };
        setError(tr(messages[discError.reason], { 0: discError.disc, 1: discError.track }));
      }
      return;
    }
    if (data.discs && new TextEncoder().encode(JSON.stringify(data.discs)).length > 6 * 1024 * 1024) {
      setError(tr("分碟资料超过 6 MiB，请减少碟片封面大小。"));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    key.current ??= randomRequestId();
    const fields = {
      title: data.title.trim(), description: data.description,
      showInTrackList: data.showInTrackList,
      discs: data.discs,
      credits: data.credits.map((credit) => ({ ...credit, name: credit.name.trim() })),
      externalIds: data.externalIds.map((external) => ({ ...external, value: external.value.trim() })), tags,
    };
    pending.current ??= { key: key.current, work, fields, input: { ...data, ...fields }, location };
    const request = pending.current;
    const visibilityChanged = request.work && request.fields.showInTrackList !== request.work.showInTrackList;
    try {
      const result = packageImport.current?.work ?? (request.work ? await api.update(request.work, request.fields, request.key) :
        await api.create(request.input, request.key));
      if (cdDraft && request.location) {
        packageImport.current ??= { work: result, location: request.location, key: randomRequestId() };
        const step = packageImport.current;
        const packages = new WorkPackagesApi(services.client, result.workId);
        if (!step.previewId) step.previewId = (await packages.preview({ ...step.location, kind: "cd_dump" })).previewId;
        await packages.confirm(step.previewId, step.key);
        services.invalidateLibraries();
      }
      if (visibilityChanged) services.invalidateLibraries();
      // 离开页面不撤销已提交的服务端写入，但完成后不能再导航或更新旧界面。
      if (mounted.current) saved(result);
    } catch (failure) {
      const unknown = failure instanceof ApiError && (failure.status === 0 || failure.status >= 500 || failure.code === "INVALID_RESPONSE");
      if (visibilityChanged && unknown) services.invalidateLibraries();
      if (!mounted.current) return;
      setUncertain(unknown);
      if (packageImport.current) {
        if (!unknown) {
          packageImport.current.previewId = undefined;
          packageImport.current.key = randomRequestId();
        }
        setError(tr("专辑已创建，目录导入尚未完成。可以重试导入，或打开专辑查看。") + " " + errorMessage(failure));
      } else if (unknown) {
        setError(tr("暂时无法确认保存结果。已锁定本次内容，请重试确认保存；关闭后请先查看最新资料，避免重复操作。"));
      } else if (work && failure instanceof ApiError && (failure.code === "CONFLICT" || failure.code === "REVISION_CONFLICT" || failure.status === 409)) {
        setConflict(true);
        setError(tr("作品资料已被修改。请刷新最新资料后重新编辑，当前修改不会覆盖它。"));
      } else setError(errorMessage(failure));
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const leave = () => {
    if (busyRef.current) return;
    close();
    if (uncertain || packageImport.current) refresh?.();
  };
  const createLabel = createWorkLabel(type.id);
  const locked = busy || conflict || uncertain || !!packageImport.current;
  function inspect(draft: CDDirectoryInfo) {
    inspected.current = draft;
    update({ title: draft.title || data.title, description: draft.discs?.length ? data.description : draft.description || data.description,
      discs: draft.discs,
      credits: draft.credits.length ? draft.credits : data.credits, discToc: draft.discToc,
      ...(draft.coverImage ? { coverImage: draft.coverImage, coverUrl: undefined } : {}) });
  }
  function chooseLocation(next: PackageLocation | null) {
    setLocation(next);
    const previous = inspected.current;
    if (!previous) return;
    inspected.current = null;
    update({ discToc: undefined, discs: undefined, ...(data.title === previous.title ? { title: "" } : {}),
      ...(data.description === previous.description ? { description: "" } : {}),
      ...(data.credits === previous.credits ? { credits: [] } : {}),
      ...(data.coverImage === previous.coverImage ? { coverImage: undefined } : {}) });
  }
  return <Modal title={tr(work ? "编辑作品资料" : cdDraft ? "新建专辑" : createLabel ?? "新建作品")} close={leave}>
    <form className="work-editor" onSubmit={(event) => {
      event.preventDefault();
      if (event.target === event.currentTarget) void save();
    }}>
      <fieldset disabled={locked || readingCover}>
        {cdDraft ? <CDDraftLocation pluginId={type.pluginId} onLocation={chooseLocation} onInspect={inspect} disabled={locked} onBusyChange={setInspecting} /> :
        <label>{tr("内容类型")}
          <select aria-label={tr("内容类型")} value={type.id} disabled>
            <option value={type.id}>{tr(type.name)}</option>
          </select>
        </label>}
        <div className="work-name-input">
          <label>{tr(cdDraft ? "专辑名" : "作品标题")}
            <input required maxLength={256} value={data.title} onChange={(event) => update({ title: event.target.value })} />
          </label>
          {cdDraft && <button type="button" disabled={inspecting || readingCover} onClick={() => setSearchOpen(true)}>{tr("搜索专辑信息")}</button>}
        </div>
        <label>{tr(cdDraft ? "专辑内容" : "作品简介")}
          <textarea maxLength={16384} rows={5} value={data.description}
            onChange={(event) => update({ description: event.target.value })} />
        </label>
        {cdDraft && <CDAlbumCoverInput value={data.coverImage || data.coverUrl} change={coverImage => update({ coverImage, coverUrl: undefined })}
          onBusyChange={setReadingCover} />}
        {type.id === "cd_album" && <CDDiscEditor discs={data.discs ?? []} onBusyChange={setReadingCover}
          change={discs => update({ discs, discToc: discs.length > 1 ? undefined : data.discToc })} />}
        {type.library?.trackListOptional && <label className="work-track-visibility">
          <input type="checkbox" checked={data.showInTrackList}
            onChange={(event) => update({ showInTrackList: event.target.checked })} />
          {tr("在曲目列表中显示本专辑的曲目")}
        </label>}
        <WorkMetadataFields data={data} type={type} update={update} />
        <label>{tr("标签（每行一个）")}
          <textarea rows={3} value={tagText} onChange={(event) => {
            key.current = null; pending.current = null; setError(null); setTagText(event.target.value);
          }} />
        </label>
      </fieldset>
      <ErrorNotice error={error} />
      <div className="work-actions">
        {conflict ? <button type="button" onClick={() => { close(); refresh?.(); }}>{tr("刷新最新资料")}</button> :
          <button className="primary" disabled={busy || inspecting || readingCover || !data.title.trim()}>
            {busy ? tr("正在保存…") : packageImport.current ? tr("重试导入") : uncertain ? tr("重试确认保存") : tr(work ? "保存修改" : createLabel ?? "创建作品")}
          </button>}
        {packageImport.current ? <button type="button" disabled={busy} onClick={() => saved(packageImport.current!.work)}>{tr("查看专辑")}</button> :
          <button type="button" disabled={busy} onClick={leave}>{tr(uncertain ? "关闭并刷新查看" : "取消")}</button>}
      </div>
    </form>
    {searchOpen && <CDAlbumSearch data={data} local={!!inspected.current?.discs?.length} choose={update} close={() => setSearchOpen(false)} />}
  </Modal>;
}
