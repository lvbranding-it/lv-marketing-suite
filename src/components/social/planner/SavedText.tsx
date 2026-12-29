import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const WAIT = 900;

/**
 * A text field that saves itself: shortly after the typing stops, when it is
 * left, and when the panel it is in closes. Text that arrives from elsewhere,
 * such as BOSS or a teammate, shows unless this person is in the middle of typing.
 */
export default function SavedText({ value, onSave, rows, className, ...rest }: {
  value: string;
  onSave: (value: string) => void;
  /** More than one row makes a text area that grows with its text. */
  rows?: number;
  id?: string; placeholder?: string; maxLength?: number; className?: string; list?: string; "aria-label"?: string;
}) {
  const [text, setText] = useState(value);
  const area = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ text: string; timer: number } | null>(null);
  const save = useRef(onSave);
  useEffect(() => { save.current = onSave; });
  useEffect(() => { if (!pending.current) setText(value); }, [value]);

  const flush = () => {
    if (!pending.current) return;
    window.clearTimeout(pending.current.timer);
    const typed = pending.current.text;
    pending.current = null;
    save.current(typed);
  };
  useEffect(() => flush, []);
  const change = (typed: string) => {
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = { text: typed, timer: window.setTimeout(flush, WAIT) };
    setText(typed);
  };
  useEffect(() => {
    if (!area.current) return;
    area.current.style.height = "auto";
    area.current.style.height = `${area.current.scrollHeight + 2}px`;
  }, [text]);

  if (!rows) return <Input {...rest} value={text} onChange={(event) => change(event.target.value)} onBlur={flush} className={className} />;
  return <Textarea {...rest} ref={area} rows={rows} value={text} onChange={(event) => change(event.target.value)} onBlur={flush} className={cn("min-h-0 resize-none overflow-hidden", className)} />;
}
