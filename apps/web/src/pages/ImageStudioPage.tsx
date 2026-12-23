import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Camera, Download, ImagePlus, Trash2, WandSparkles } from "lucide-react";
import { api } from "../api";

const MAX_IMAGES = 16;
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const BUILT_IN_MODELS = ["gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"];

interface GenerateResult { requestId: string; model: string; expiresAt: string; mimeType: string; imageUrl: string; }

function referencedImageNumbers(prompt: string): number[] {
  const numbers = new Set<number>();
  const pattern = /(?:[^\w]|^)image_(\d+)(?!\w)/g;
  for (const match of prompt.matchAll(pattern)) numbers.add(Number(match[1]));
  return [...numbers].sort((a, b) => a - b);
}

export function ImageStudioPage() {
  const [files, setFiles] = useState<File[]>([]);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [prompt, setPrompt] = useState("");
  const [modelChoice, setModelChoice] = useState(BUILT_IN_MODELS[0]);
  const [customModel, setCustomModel] = useState("");
  const [size, setSize] = useState("auto");
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const promptRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    if (!selected.length) return;
    const nextError = selected.find((file) => !IMAGE_TYPES.includes(file.type))
      ? "仅支持 PNG、JPG 和 WebP 图片。"
      : selected.find((file) => file.size > MAX_FILE_SIZE)
        ? "单张图片不能超过 25 MB。"
        : files.length + selected.length > MAX_IMAGES
          ? `最多只能上传 ${MAX_IMAGES} 张参考图片。`
          : "";
    if (nextError) { setError(nextError); return; }
    setError(""); setResult(null); setFiles((current) => [...current, ...selected]);
  }

  function removeFile(index: number) { setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index)); setResult(null); }

  function moveFile(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= files.length) return;
    setFiles((current) => { const next = [...current]; const currentFile = next[index]!; next[index] = next[target]!; next[target] = currentFile; return next; });
    setResult(null);
  }

  function insertReference(index: number) {
    const value = `image_${index + 1}`;
    const textarea = promptRef.current;
    if (!textarea) { setPrompt((current) => current + (current ? " " : "") + value); return; }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    setPrompt(prompt.slice(0, start) + value + prompt.slice(end));
    requestAnimationFrame(() => { textarea.focus(); const caret = start + value.length; textarea.setSelectionRange(caret, caret); });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const references = referencedImageNumbers(prompt);
    const invalidReference = references.find((number) => number < 1 || number > files.length);
    if (!files.length) { setError("请至少上传一张参考图片。"); return; }
    if (invalidReference) { setError(`提示词引用了 image_${invalidReference}，但当前没有对应的参考图。`); return; }
    const selectedModel = modelChoice === "custom" ? customModel.trim() : modelChoice;
    if (!selectedModel) { setError("请输入自定义模型 ID。"); return; }
    setBusy(true); setResult(null);
    const form = new FormData();
    files.forEach((file) => form.append("image", file));
    form.append("prompt", prompt); form.append("model", selectedModel); form.append("size", size);
    try { setResult(await api<GenerateResult>("/api/v1/image-studio/generate", { method: "POST", body: form })); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : String(requestError)); }
    finally { setBusy(false); }
  }

  return (
    <div className="page">
      <header className="page-heading"><h1>参考图改图</h1><p>最多上传 16 张参考图，可在提示词中用 image_1、image_2 等引用。</p></header>
      <div className="image-workspace">
        <form className="image-controls" onSubmit={submit}>
          <div className="reference-picker">
            <div className="field-label-row"><span>参考图</span><small>{files.length} / {MAX_IMAGES}</small></div>
            <div className="reference-grid">
              {files.map((file, index) => <div className="reference-item" key={`${file.name}-${file.lastModified}-${file.size}`}>
                <img src={previewUrls[index]} alt={`参考图 image_${index + 1}`} /><span className="reference-index">image_{index + 1}</span>
                <div className="reference-actions">
                  <button type="button" className="icon-button compact" onClick={() => moveFile(index, -1)} disabled={index === 0} aria-label={`上移 image_${index + 1}`} title="上移"><ArrowUp size={14} /></button>
                  <button type="button" className="icon-button compact" onClick={() => moveFile(index, 1)} disabled={index === files.length - 1} aria-label={`下移 image_${index + 1}`} title="下移"><ArrowDown size={14} /></button>
                  <button type="button" className="icon-button compact danger" onClick={() => removeFile(index)} aria-label={`删除 image_${index + 1}`} title="删除"><Trash2 size={14} /></button>
                </div><span className="reference-name" title={file.name}>{file.name}</span>
              </div>)}
              {files.length < MAX_IMAGES && <label className="image-upload add-reference"><ImagePlus size={24} /><strong>{files.length ? "继续添加" : "上传参考图"}</strong><span>PNG、JPG 或 WebP</span><input type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={addFiles} /></label>}
            </div>
          </div>
          <label className="field"><div className="field-label-row"><span>修改需求</span><small>可引用参考图</small></div>
            <div className="reference-chips" aria-label="插入参考图引用">{files.map((_, index) => <button type="button" key={index} onClick={() => insertReference(index)}>image_{index + 1}</button>)}</div>
            <textarea ref={promptRef} value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={7} placeholder="例如：保留 image_1 的主体，把 image_2 的配色应用到背景。" required />
          </label>
          <div className="form-grid two-columns">
            <label className="field"><span>模型</span><select value={modelChoice} onChange={(event) => setModelChoice(event.target.value)}>{BUILT_IN_MODELS.map((value) => <option value={value} key={value}>{value}</option>)}<option value="custom">自定义…</option></select>{modelChoice === "custom" && <input className="custom-model-input" value={customModel} onChange={(event) => setCustomModel(event.target.value)} placeholder="输入模型 ID" required />}</label>
            <label className="field"><span>尺寸</span><select value={size} onChange={(event) => setSize(event.target.value)}><option value="auto">自动</option><option value="1024x1024">1024 × 1024</option><option value="1024x1536">1024 × 1536</option><option value="1536x1024">1536 × 1024</option></select></label>
          </div>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button full-width" disabled={busy || !files.length}><WandSparkles size={18} />{busy ? "处理中" : "生成结果"}</button>
        </form>
        <section className="image-result"><div className="section-heading"><div><h2>结果图</h2><p>{result ? `ID ${result.requestId.slice(0, 8)} · ${result.model}` : "等待生成"}</p></div>{result && <a className="icon-button" href={result.imageUrl} download={`image-result-${result.requestId}.png`} title="下载结果" aria-label="下载结果"><Download size={18} /></a>}</div>
          <div className={`result-canvas ${result ? "has-image" : ""}`}>{result ? <img src={result.imageUrl} alt="生成结果" /> : <><Camera size={30} /><span>结果将在这里显示</span></>}</div>
        </section>
      </div>
    </div>
  );
}
