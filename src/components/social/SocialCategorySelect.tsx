import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryMeta, SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";

export function CategoryBadge({ value }: { value?: string | null }) {
  const category = categoryMeta(value);
  return <span className="inline-flex items-center gap-1.5 text-xs"><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: category?.color ?? "#64748b" }} />{category?.label ?? "Unassigned"}</span>;
}

export function CategorySelect({ value, onChange, disabled }: { value: SocialCategory | null; onChange: (value: SocialCategory | null) => void; disabled?: boolean }) {
  return <div className="space-y-2">
    <Label htmlFor="social-category">Content category</Label>
    <Select value={value ?? "unassigned"} onValueChange={(value) => onChange(value === "unassigned" ? null : value as SocialCategory)} disabled={disabled}>
      <SelectTrigger id="social-category"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="unassigned">Unassigned</SelectItem>{["Core six", "Supporting"].map((group) => <SelectGroup key={group}>
        <SelectLabel>{group}</SelectLabel>{SOCIAL_CATEGORIES.filter((category) => category.group === group).map((category) => <SelectItem key={category.id} value={category.id}><CategoryBadge value={category.id} /></SelectItem>)}
      </SelectGroup>)}</SelectContent>
    </Select>
    <p className="text-xs text-muted-foreground">{categoryMeta(value)?.description ?? "Choose one primary category per post to track your content mix."}</p>
  </div>;
}
