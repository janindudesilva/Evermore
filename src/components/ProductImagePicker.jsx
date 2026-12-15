import { useEffect, useState } from "react";
import { Image, X } from "lucide-react";
import { resolveProductImage } from "../utils/productImages";

const MAX_FILES = 6;
const MEBIBYTE = 1024 * 1024;
const fileKey = (file) => `${file.name}:${file.size}:${file.lastModified}`;

export default function ProductImagePicker({ existing, files, onFilesChange, onRemoveExisting }) {
  const [error, setError] = useState("");

  function addFiles(event) {
    const next = new Map(files.map((file) => [fileKey(file), file]));
    for (const file of event.target.files) next.set(fileKey(file), file);
    event.target.value = "";
    const selected = [...next.values()];
    if (existing.length + selected.length > MAX_FILES) return setError("A product can have up to six images.");
    if (selected.some(({ size }) => size === 0 || size > 2 * MEBIBYTE)) return setError("Each image must be 2 MB or smaller.");
    if (selected.reduce((total, { size }) => total + size, 0) > 4 * MEBIBYTE) return setError("Select up to 4 MB of images per save.");
    setError("");
    onFilesChange(selected);
  }

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="mb-1 flex items-center gap-1.5 text-xs font-medium"><Image size={13} className="text-gold" aria-hidden="true" /> Upload images</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={addFiles}
          aria-describedby="product-image-limits" className="block w-full text-xs text-ink-soft file:mr-2 file:rounded-full file:border file:border-line file:bg-paper file:px-3 file:py-2 file:text-ink" />
      </label>
      <p id="product-image-limits" className="text-xs text-ink-soft">JPEG, PNG or WebP. Up to 6 images, 2 MB each and 4 MB per save.</p>
      {error && <p role="alert" className="text-xs text-wine">{error}</p>}
      {(existing.length > 0 || files.length > 0) && (
        <ul className="grid grid-cols-3 gap-2">
          {existing.map((image, index) => (
            <Preview key={`${image}:${index}`} source={resolveProductImage(image)} label={`Existing image ${index + 1}`}
              onRemove={() => { setError(""); onRemoveExisting(image); }} />
          ))}
          {files.map((file) => (
            <LocalPreview key={fileKey(file)} file={file} onRemove={() => {
              setError("");
              onFilesChange(files.filter((candidate) => candidate !== file));
            }} />
          ))}
        </ul>
      )}
    </div>
  );
}

function LocalPreview({ file, onRemove }) {
  const [source, setSource] = useState(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <Preview source={source} label={file.name} onRemove={onRemove} />;
}

function Preview({ source, label, onRemove }) {
  return (
    <li className="relative min-w-0">
      <div className="aspect-square overflow-hidden rounded-xl border border-line bg-paper">
        {source && <img src={source} alt={label} className="h-full w-full object-cover" />}
      </div>
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`}
        className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full border border-line bg-paper text-ink hover:text-wine">
        <X size={14} aria-hidden="true" />
      </button>
      <span title={label} className="block truncate text-[11px] text-ink-soft">{label}</span>
    </li>
  );
}
