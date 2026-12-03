import { useLocale } from "./locale";
import type { Candidate } from "../src/deck";
export function PreviewView({
  candidate,
  local,
}: {
  candidate: Candidate;
  local: boolean;
}) {
  const { t } = useLocale();
  const { preview, title } = candidate;
  const unavailable = !local
    ? t("previewLocal")
    : "error" in preview
      ? t(`preview.${preview.error}`)
      : null;
  if (unavailable || !("file" in preview))
    return (
      <div className="preview missing">
        <strong>{local && "pending" in preview ? t("previewPending") : t("previewNone")}</strong>
        <p>{unavailable}</p>
      </div>
    );
  return <Snapshot file={preview.file} title={title} />;
}

export type SnapshotMedia = { file: string; title: string };
export function Snapshot({ file, title }: SnapshotMedia) {
  const src = "/media/" + file;
  return (
    <div className="preview">
      {file.endsWith(".html") ? (
        <iframe
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="lazy"
          tabIndex={-1}
          title={title}
          src={src}
        />
      ) : (
        <img draggable={false} src={src} alt={title} />
      )}
    </div>
  );
}
