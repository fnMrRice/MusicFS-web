import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/ui";
import { tr } from "../../i18n";

async function readCover(file: File): Promise<string> {
  if (file.size > 32 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Unsupported image");
  }
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.72, 0.55]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= 4 * Math.floor((512 * 1024) / 3)) return data;
    }
    throw new Error("Cover too large");
  } finally { image.close(); }
}

export function CDAlbumCoverInput({ value, change, onBusyChange, label = tr("专辑封面") }: {
  value?: string; change: (value?: string) => void; onBusyChange: (busy: boolean) => void; label?: string;
}) {
  const generation = useRef(0);
  const [error, setError] = useState(false);
  useEffect(() => () => { generation.current++; }, []);
  async function select(file: File) {
    const id = ++generation.current;
    onBusyChange(true);
    setError(false);
    try {
      const data = await readCover(file);
      if (generation.current === id) change(data);
    } catch {
      if (generation.current === id) setError(true);
    } finally {
      if (generation.current === id) onBusyChange(false);
    }
  }
  return <div className="cd-cover-input">
    <span className="cd-cover-preview">{value
      ? <img src={value} alt={label} referrerPolicy="no-referrer" />
      : <Icon name="disc" size={32} />}</span>
    <label>{label}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void select(file);
    }} /></label>
    {value && <button type="button" onClick={() => { generation.current++; onBusyChange(false); change(); }}>{tr("移除封面")}</button>}
    {error && <p role="alert">{tr("无法读取封面，请选择 32 MiB 以内的 JPG、PNG 或 WebP 图片。")}</p>}
  </div>;
}
