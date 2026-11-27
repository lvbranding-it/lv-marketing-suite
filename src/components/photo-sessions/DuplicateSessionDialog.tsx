import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { useDuplicateSession } from "@/hooks/usePhotoSessions";
import { nextSelectionName, wasPicked, type PhotoPick } from "@/lib/photo-sessions/duplicate";
import type { PhotoSession, SessionPhoto } from "@/integrations/supabase/types";

interface DuplicateSessionDialogProps {
  session: PhotoSession;
  photos: SessionPhoto[];
  open: boolean;
  onClose: () => void;
}

type InvoiceType = PhotoSession["invoice_type"];

/**
 * Starts a new session from this one's photos, for the same client, so they
 * can pick more after this round was delivered or archived.
 *
 * The package was usually used up in the first session, so a duplicate starts
 * by billing every photo the client picks at a price per photo. A package of
 * included photos is optional. The other settings start as this session's.
 */
export default function DuplicateSessionDialog({ session, photos, open, onClose }: DuplicateSessionDialogProps) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const duplicate = useDuplicateSession();

  const picked = photos.filter((photo) => wasPicked(photo.status)).length;
  const unpicked = photos.length - picked;

  const [name, setName] = useState("");
  const [pick, setPick] = useState<PhotoPick>("unpicked");
  const [withPackage, setWithPackage] = useState(false);
  const [included, setIncluded] = useState("1");
  const [extraPrice, setExtraPrice] = useState("0");
  const [invoiceType, setInvoiceType] = useState<InvoiceType>("none");
  const [sessionFee, setSessionFee] = useState("0");
  const [allowZip, setAllowZip] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(nextSelectionName(session.name));
    setPick(unpicked > 0 ? "unpicked" : "all");
    setWithPackage(false);
    setIncluded(String(session.photo_limit > 0 ? session.photo_limit : 1));
    setExtraPrice(String(Number(session.extra_photo_price ?? 0)));
    setInvoiceType(session.invoice_type ?? "none");
    setSessionFee(String(Number(session.session_fee ?? 0)));
    setAllowZip(session.allow_zip_download);
    // Opening is what resets the form; the photo counts only set the starting choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session.id]);

  const count = pick === "all" ? photos.length : unpicked;
  const limit = Math.max(0, Math.floor(Number(included) || 0));
  const price = Math.max(0, Number(extraPrice) || 0);
  // Without a package the price is the whole point; with one, it needs at least one photo in it.
  const pricingProblem = !withPackage && price <= 0 ? "Set the price per photo." : withPackage && limit < 1 ? "A package includes at least 1 photo." : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim() || !count || pricingProblem) return;
    try {
      const result = await duplicate.mutateAsync({
        source: session,
        name,
        photos: pick,
        charge_every_photo: !withPackage,
        photo_limit: withPackage ? limit : 0,
        extra_photo_price: price,
        allow_zip_download: allowZip,
        invoice_type: invoiceType,
        session_fee: Math.max(0, Number(sessionFee) || 0),
      });
      toast({ description: `New session ready with ${result.photoCount} photo${result.photoCount === 1 ? "" : "s"}. Copy the client link to send it.` });
      onClose();
      navigate(`/photo-sessions/${result.session.id}`);
    } catch (error) {
      toast({ description: error instanceof Error && error.message ? error.message : "The session could not be duplicated.", variant: "destructive" });
    }
  };

  const choice = (value: PhotoPick, title: string, detail: string, disabled = false) => (
    <label className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm ${disabled ? "opacity-50" : "cursor-pointer"} ${pick === value ? "border-primary bg-primary/5" : ""}`}>
      <input type="radio" name="duplicate-photos" className="mt-0.5 h-4 w-4" checked={pick === value} disabled={disabled} onChange={() => setPick(value)} />
      <span className="space-y-0.5">
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !duplicate.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Duplicate for a new selection</DialogTitle>
          <DialogDescription>
            A new session for {session.client_name} with its own client link, so they can pick more photos. This session stays as it is.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="duplicate-name">Session Name <span className="text-destructive">*</span></Label>
            <Input id="duplicate-name" value={name} onChange={(event) => setName(event.target.value)} />
            {!name.trim() && <p className="text-xs text-destructive">Session name is required</p>}
          </div>

          <div role="radiogroup" aria-label="Photos in the new session" className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Photos</p>
            {choice(
              "unpicked",
              `The ${unpicked} photo${unpicked === 1 ? "" : "s"} not picked yet`,
              picked > 0 ? `The ${picked} picked in this session are left out.` : "Nothing has been picked in this session yet.",
              unpicked === 0,
            )}
            {choice("all", `All ${photos.length} photo${photos.length === 1 ? "" : "s"}`, "Every photo starts unpicked, including ones picked before.", photos.length === 0)}
          </div>

          <Separator />

          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Pricing</p>
          <div className="space-y-1.5">
            <Label htmlFor="duplicate-price">Price per Photo ($) <span className="text-destructive">*</span></Label>
            <Input id="duplicate-price" type="number" min={0} step="0.01" value={extraPrice} onChange={(event) => setExtraPrice(event.target.value)} />
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <input id="duplicate-package" type="checkbox" className="h-4 w-4 rounded" checked={withPackage} onChange={(event) => setWithPackage(event.target.checked)} />
              <Label htmlFor="duplicate-package" className="cursor-pointer">Include a package of photos (optional)</Label>
            </div>
            {withPackage && (
              <div className="space-y-1.5 pl-6">
                <Label htmlFor="duplicate-included">Photos Included</Label>
                <Input id="duplicate-included" type="number" min={1} className="w-28" value={included} onChange={(event) => setIncluded(event.target.value)} />
              </div>
            )}
          </div>
          <p className={`text-xs ${pricingProblem ? "text-destructive" : "text-muted-foreground"}`}>
            {pricingProblem
              ?? (withPackage
                ? `${limit} photo${limit === 1 ? "" : "s"} included; each one past that is $${price.toFixed(2)}.`
                : `Every photo the client picks is $${price.toFixed(2)}, invoiced when they confirm.`)}
          </p>

          <Separator />

          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Invoice</p>
          <div className="space-y-1.5">
            <Label htmlFor="duplicate-invoice">Invoice Type</Label>
            <select
              id="duplicate-invoice"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={invoiceType}
              onChange={(event) => setInvoiceType(event.target.value as InvoiceType)}
            >
              <option value="none">No invoice</option>
              <option value="session">Session fee (auto-created via Wave)</option>
              <option value="manual">Manual — I'll handle it in Wave</option>
            </select>
          </div>
          {invoiceType === "session" && (
            <div className="space-y-1.5">
              <Label htmlFor="duplicate-fee">Session Fee ($)</Label>
              <Input id="duplicate-fee" type="number" min={0} step="0.01" value={sessionFee} onChange={(event) => setSessionFee(event.target.value)} />
              <p className="text-xs text-muted-foreground">Billed again for this session when you send its invoice. Set 0, or No invoice, if this round only bills extra photos.</p>
            </div>
          )}

          <div className="flex items-center gap-2">
            <input id="duplicate-zip" type="checkbox" className="h-4 w-4 rounded" checked={allowZip} onChange={(event) => setAllowZip(event.target.checked)} />
            <Label htmlFor="duplicate-zip" className="cursor-pointer">Allow client to download edited photos (ZIP)</Label>
          </div>

          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Carried over: the client, their email, CC recipients and branch. Not carried over: picks, comments, invoices and delivered files.
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" disabled={duplicate.isPending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={duplicate.isPending || !name.trim() || !count || Boolean(pricingProblem)}>
              {duplicate.isPending ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}
              Create Session with {count} Photo{count === 1 ? "" : "s"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
