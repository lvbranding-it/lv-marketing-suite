import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const WAIT = 900;
/** Where the browser can, it grows the field with its text. Elsewhere it is measured. */
const GROWS = typeof CSS !== "undefined" && Boolean(CSS.supports?.("field-sizing", "content"));

/**
 * A text field that saves itself: shortly after the typing stops, when it is
 * left, and when the window it is in closes. Text that arrives from elsewhere,
 * such as BOSS or a teammate, shows unless this person is in the middle of typing.
 */
export default function SavedText({ value, onSave, onText, onPassage, rows, bare, oneLine, area: given, className, ...rest }: {
  value: string;
  onSave: (value: string) => void;
  /** What the field shows, as it is typed. */
  onText?: (text: string) => void;
  /** The words selected in it, or nothing. */
  onPassage?: (words: string) => void;
  /** Makes a text area that grows with its text, and starts with this many lines. */
  rows?: number;
  /** Without the look of a field, for one that already sits in a frame. */
  bare?: boolean;
  /** A title: it can fill several lines, but it has no line breaks. */
  oneLine?: boolean;
  area?: RefObject<HTMLTextAreaElement | null>;
  id?: string; placeholder?: string; maxLength?: number; className?: string; list?: string; readOnly?: boolean; "aria-label"?: string;
}) {
  const [text, setText] = useState(value);
  const own = useRef<HTMLTextAreaElement>(null);
  const area = given ?? own;
  const pending = useRef<{ text: string; timer: number } | null>(null);
  const calls = useRef({ onSave, onText });
  useEffect(() => { calls.current = { onSave, onText }; });
  useEffect(() => { if (!pending.current) setText(value); }, [value]);
  useEffect(() => { calls.current.onText?.(text); }, [text]);

  const flush = () => {
    if (!pending.current) return;
    window.clearTimeout(pending.current.timer);
    const typed = pending.current.text;
    pending.current = null;
    calls.current.onSave(typed);
  };
  useEffect(() => flush, []);
  const change = (raw: string) => {
    const typed = oneLine ? raw.replace(/\s*\n\s*/g, " ") : raw;
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = { text: typed, timer: window.setTimeout(flush, WAIT) };
    setText(typed);
  };
  useEffect(() => {
    const field = area.current;
    if (GROWS || !field) return;
    const fit = () => { field.style.height = "auto"; field.style.height = `${field.scrollHeight + 2}px`; };
    fit();
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => { if (field.clientWidth !== width) { width = field.clientWidth; fit(); } });
    observer.observe(field);
    return () => observer.disconnect();
  }, [area, text]);

  if (!rows) return <Input {...rest} value={text} onChange={(event) => change(event.target.value)} onBlur={flush} className={className} />;
  const props = {
    ...rest, ref: area, rows, value: text, onBlur: flush,
    onChange: (event: { target: { value: string } }) => change(event.target.value),
    onSelect: onPassage && ((event: { currentTarget: HTMLTextAreaElement }) => { const { selectionStart, selectionEnd, value: shown } = event.currentTarget; onPassage(shown.slice(selectionStart, selectionEnd)); }),
    onKeyDown: oneLine ? (event: KeyboardEvent) => { if (event.key === "Enter") event.preventDefault(); } : undefined,
    style: GROWS && rows > 1 ? { minHeight: `calc(${rows}lh + 1rem)` } : undefined,
    className: cn("min-h-0 resize-none overflow-hidden [field-sizing:content]", bare && "block w-full bg-transparent outline-none placeholder:text-muted-foreground/70", className),
  };
  return bare ? <textarea {...props} /> : <Textarea {...props} />;
}
