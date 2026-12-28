import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, CalendarPlus, Check, Clock3, Copy, ExternalLink, Link2, Loader2, Pencil, Plus, RefreshCw, Settings2, Trash2, Unplug, UserRound, X } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import Header from "@/components/layout/Header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/hooks/useOrg";
import { useToast } from "@/hooks/use-toast";
import { appointmentProblem, downloadAppointmentCalendar, earliestBookable, localDateTime, zonedDateTimeToIso } from "@/lib/appointments";

type PageRow = {
  id: string; org_id: string; slug: string; title: string; description: string; timezone: string;
  duration_minutes: number; buffer_minutes: number; minimum_notice_hours: number; booking_window_days: number;
  confirmation_message: string; confirmation_url: string; brand_color: string; is_active: boolean;
};
type HostRow = { id: string; page_id: string; org_id: string; user_id: string | null; display_name: string; email: string; avatar_url: string | null; is_enabled: boolean; is_default: boolean };
type AvailabilityRow = { id: string; host_id: string; weekday: number; start_time: string; end_time: string };
type BookingRow = { id: string; host_id: string; guest_name: string; guest_email: string; guest_phone: string | null; company: string | null; project_notes: string | null; starts_at: string; ends_at: string; status: string; meeting_url: string | null; provider: string | null };
type ConnectionRow = { host_id: string; provider: "google" | "microsoft"; account_email: string | null; connected_at: string };

const DAYS = [
  { value: 1, label: "Monday" }, { value: 2, label: "Tuesday" }, { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" }, { value: 5, label: "Friday" }, { value: 6, label: "Saturday" }, { value: 7, label: "Sunday" },
];

const formatBooking = (iso: string, timezone: string) => new Intl.DateTimeFormat("en-US", {
  timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
}).format(new Date(iso));

export default function AppointmentSchedulerAdmin() {
  const { org, loading: orgLoading } = useOrg();
  const { toast } = useToast();
  const [page, setPage] = useState<PageRow | null>(null);
  const [hosts, setHosts] = useState<HostRow[]>([]);
  const [availability, setAvailability] = useState<AvailabilityRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [connections, setConnections] = useState<ConnectionRow[]>([]);
  // Whether each connected calendar answers. A calendar that stopped answering
  // was noticed only by prospects, whose bookings were then refused.
  const [calendarChecks, setCalendarChecks] = useState<Record<string, { ok: boolean; reason?: string } | "checking">>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState("");
  const [hostDraft, setHostDraft] = useState({ display_name: "", email: "" });
  const [blockDraft, setBlockDraft] = useState({ host_id: "", date: "", start: "09:00", end: "09:30", reason: "" });
  const [availabilityDraft, setAvailabilityDraft] = useState({ host_id: "", weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" });
  const [editing, setEditing] = useState<BookingRow | null>(null);
  const [editDraft, setEditDraft] = useState({ host_id: "", guest_name: "", guest_email: "", guest_phone: "", company: "", project_notes: "", date: "", time: "" });
  const [managingId, setManagingId] = useState("");

  const load = useCallback(async () => {
    if (!org?.id) return;
    setLoading(true);
    const ensure = await (supabase as any).rpc("ensure_appointment_booking_page", {
      p_org_id: org.id,
      p_slug: "lv-branding-consultation",
      p_admin_email: "admin@lvbranding.com",
    });
    if (ensure.error) {
      toast({ variant: "destructive", title: "Appointment calendar unavailable", description: ensure.error.message });
      setLoading(false);
      return;
    }
    const pageResult = await (supabase as any).from("appointment_booking_pages").select("*").eq("org_id", org.id).single();
    if (pageResult.error) {
      toast({ variant: "destructive", title: "Could not load calendar", description: pageResult.error.message });
      setLoading(false);
      return;
    }
    const nextPage = pageResult.data as PageRow;
    const [hostsResult, availabilityResult, bookingsResult, connectionsResult] = await Promise.all([
      (supabase as any).from("appointment_hosts").select("*").eq("page_id", nextPage.id).order("is_default", { ascending: false }).order("display_name"),
      (supabase as any).from("appointment_host_availability").select("*").eq("org_id", org.id).order("weekday"),
      (supabase as any).from("appointment_bookings").select("*").eq("org_id", org.id).order("starts_at", { ascending: true }),
      (supabase as any).rpc("appointment_calendar_connection_status", { p_org_id: org.id }),
    ]);
    setPage(nextPage);
    setHosts(hostsResult.data || []);
    setAvailability(availabilityResult.data || []);
    setBookings(bookingsResult.data || []);
    setConnections(connectionsResult.data || []);
    for (const connection of (connectionsResult.data || []) as ConnectionRow[]) void checkCalendar(connection.host_id);
    const loadedHosts = (hostsResult.data || []) as HostRow[];
    const loadedAvailability = (availabilityResult.data || []) as AvailabilityRow[];
    const firstHost = loadedHosts[0]?.id || "";
    setBlockDraft((draft) => ({ ...draft, host_id: draft.host_id || firstHost }));
    setAvailabilityDraft((draft) => {
      const hostId = loadedHosts.some((host) => host.id === draft.host_id) ? draft.host_id : firstHost;
      const rows = loadedAvailability.filter((row) => row.host_id === hostId);
      return {
        host_id: hostId,
        weekdays: rows.map((row) => row.weekday),
        start: rows[0]?.start_time?.slice(0, 5) || "09:00",
        end: rows[0]?.end_time?.slice(0, 5) || "17:00",
      };
    });
    setLoading(false);
  }, [org?.id, toast]);

  useEffect(() => { if (!orgLoading) void load(); }, [orgLoading, load]);

  const publicUrl = page ? `${window.location.origin}/book/${page.slug}` : "";
  const embedCode = page ? `<iframe src="${publicUrl}?embed=1" title="Schedule a consultation with LV Branding" width="100%" height="820" style="border:0;border-radius:24px" loading="lazy"></iframe>` : "";

  const copy = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(""), 1800);
  };

  const savePage = async () => {
    if (!page) return;
    setSaving(true);
    const { id, org_id: _orgId, ...updates } = page;
    const { error } = await (supabase as any).from("appointment_booking_pages").update(updates).eq("id", id);
    setSaving(false);
    toast(error ? { variant: "destructive", title: "Settings were not saved", description: error.message } : { title: "Calendar settings saved" });
    if (!error) void load();
  };

  const addHost = async () => {
    if (!page || !org || !hostDraft.display_name.trim() || !hostDraft.email.trim()) return;
    const { data, error } = await (supabase as any).from("appointment_hosts").insert({
      page_id: page.id, org_id: org.id, display_name: hostDraft.display_name.trim(), email: hostDraft.email.trim().toLowerCase(), is_enabled: true, is_default: false,
    }).select("id").single();
    if (error) return toast({ variant: "destructive", title: "Team member was not added", description: error.message });
    await (supabase as any).from("appointment_host_availability").insert([1, 2, 3, 4, 5].map((weekday) => ({ host_id: data.id, org_id: org.id, weekday, start_time: "09:00", end_time: "17:00" })));
    setHostDraft({ display_name: "", email: "" });
    toast({ title: "Team member added", description: "Weekday availability defaults to 9:00 AM–5:00 PM." });
    void load();
  };

  const updateHost = async (host: HostRow, updates: Partial<HostRow>) => {
    if (!page) return;
    if (updates.is_default) {
      await (supabase as any).from("appointment_hosts").update({ is_default: false }).eq("page_id", page.id).neq("id", host.id);
    }
    const { error } = await (supabase as any).from("appointment_hosts").update(updates).eq("id", host.id);
    if (error) toast({ variant: "destructive", title: "Team member was not updated", description: error.message });
    else void load();
  };

  const removeHost = async (host: HostRow) => {
    if (host.is_default) return toast({ variant: "destructive", title: "Choose a different default host before removing this team member." });
    const { error } = await (supabase as any).from("appointment_hosts").delete().eq("id", host.id);
    if (error) toast({ variant: "destructive", title: "Team member was not removed", description: "Hosts with appointments are retained for booking history. Disable this host instead." });
    else void load();
  };

  const saveAvailability = async () => {
    if (!org || !availabilityDraft.host_id || !availabilityDraft.weekdays.length) return;
    setSaving(true);
    const remove = await (supabase as any).from("appointment_host_availability").delete().eq("host_id", availabilityDraft.host_id);
    const add = remove.error ? remove : await (supabase as any).from("appointment_host_availability").insert(availabilityDraft.weekdays.map((weekday) => ({
      host_id: availabilityDraft.host_id, org_id: org.id, weekday, start_time: availabilityDraft.start, end_time: availabilityDraft.end,
    })));
    setSaving(false);
    toast(add.error ? { variant: "destructive", title: "Availability was not saved", description: add.error.message } : { title: "Availability saved" });
    if (!add.error) void load();
  };

  const addBlock = async () => {
    if (!org || !page || !blockDraft.host_id || !blockDraft.date) return;
    if (blockDraft.end <= blockDraft.start) return toast({ variant: "destructive", title: "The end time must be after the start time." });
    const { error } = await (supabase as any).rpc("create_appointment_busy_block", {
      p_host_id: blockDraft.host_id, p_local_date: blockDraft.date, p_start_time: blockDraft.start,
      p_end_time: blockDraft.end, p_reason: blockDraft.reason || null,
    });
    toast(error ? { variant: "destructive", title: "Time was not blocked", description: error.message } : { title: "Time blocked" });
    if (!error) setBlockDraft((draft) => ({ ...draft, date: "", reason: "" }));
  };

  const connectCalendar = async (host: HostRow, provider: "google" | "microsoft") => {
    const { data, error } = await supabase.functions.invoke("appointment-calendar-oauth", { body: { action: "start", provider, host_id: host.id } });
    if (error || !data?.url) {
      // The server's reason is in the response body; the error itself only
      // said "Edge Function returned a non-2xx status code".
      let reason: string | undefined = data?.error;
      const response = (error as { context?: Response } | null)?.context;
      if (!reason && response && typeof response.json === "function") {
        reason = await response.json().then((body: { error?: string }) => body.error).catch(() => undefined);
      }
      const name = provider === "google" ? "Google Calendar" : "Microsoft 365";
      const notSetUp = /not configured/i.test(reason ?? "");
      return toast({
        variant: "destructive",
        title: notSetUp ? `${name} isn't set up for this workspace` : `${name} could not be connected`,
        description: notSetUp
          ? `The app credentials ${name} needs have not been added to the server yet, so this calendar can't be connected.${provider === "microsoft" ? " Google Calendar can be." : ""}`
          : reason || error?.message || "Try again in a moment.",
      });
    }
    window.location.assign(data.url);
  };

  async function checkCalendar(hostId: string) {
    setCalendarChecks((current) => ({ ...current, [hostId]: "checking" }));
    const { data, error } = await supabase.functions.invoke("appointment-calendar-oauth", { body: { action: "check", host_id: hostId } });
    setCalendarChecks((current) => ({
      ...current,
      [hostId]: error ? { ok: false, reason: "The calendar check could not run. Try again shortly." } : { ok: Boolean(data?.ok), reason: data?.reason },
    }));
  }

  const disconnect = async (hostId: string) => {
    const { error } = await (supabase as any).rpc("disconnect_appointment_calendar", { p_host_id: hostId });
    toast(error ? { variant: "destructive", title: "Calendar was not disconnected", description: error.message } : { title: "Calendar disconnected" });
    if (!error) void load();
  };

  const manageBooking = async (booking: BookingRow, action: "approve" | "update" | "cancel" | "delete", updates: Record<string, unknown> = {}) => {
    if ((action === "cancel" || action === "delete") && !window.confirm(`${action === "delete" ? "Permanently delete" : "Cancel"} ${booking.guest_name}'s appointment?`)) return false;
    setManagingId(booking.id);
    const { data, error } = await supabase.functions.invoke("appointment-management", {
      body: { booking_id: booking.id, action, ...updates },
    });
    setManagingId("");
    let message = data?.error || error?.message;
    const errorResponse = (error as { context?: Response } | null)?.context;
    if (errorResponse) {
      try { message = (await errorResponse.clone().json())?.error || message; } catch { /* keep the transport error */ }
    }
    if (message) {
      toast({ variant: "destructive", title: "Appointment was not updated", description: appointmentProblem(message) });
      return false;
    }
    const labels = { approve: "Appointment approved", update: "Appointment updated", cancel: "Appointment cancelled", delete: "Appointment deleted" };
    toast({ title: labels[action], description: data?.warning ? `Saved, but external delivery needs attention: ${data.warning}` : undefined });
    await load();
    return true;
  };

  const openEditor = (booking: BookingRow) => {
    if (!page) return;
    const local = localDateTime(booking.starts_at, page.timezone);
    setEditing(booking);
    setEditDraft({
      host_id: booking.host_id,
      guest_name: booking.guest_name,
      guest_email: booking.guest_email,
      guest_phone: booking.guest_phone || "",
      company: booking.company || "",
      project_notes: booking.project_notes || "",
      date: local.date,
      time: local.time,
    });
  };

  const saveBooking = async () => {
    if (!page || !editing || !editDraft.date || !editDraft.time) return;
    const saved = await manageBooking(editing, "update", {
      ...editDraft,
      starts_at: zonedDateTimeToIso(editDraft.date, editDraft.time, page.timezone),
    });
    if (saved) setEditing(null);
  };

  const addBookingToCalendar = (booking: BookingRow) => {
    const host = hosts.find((item) => item.id === booking.host_id);
    downloadAppointmentCalendar({
      id: booking.id,
      startsAt: booking.starts_at,
      endsAt: booking.ends_at,
      hostName: host?.display_name || "LV Branding’s Team",
      meetingUrl: booking.meeting_url,
      status: booking.status === "cancelled" ? "CANCELLED" : booking.status === "pending" ? "TENTATIVE" : "CONFIRMED",
    });
  };

  const pending = useMemo(() => bookings.filter((booking) => booking.status === "pending"), [bookings]);
  const upcoming = useMemo(() => bookings.filter((booking) => booking.status === "confirmed" && new Date(booking.ends_at) >= new Date()), [bookings]);
  const past = useMemo(() => bookings.filter((booking) => booking.status !== "pending" && (booking.status !== "confirmed" || new Date(booking.ends_at) < new Date())), [bookings]);

  const bookingCard = (booking: BookingRow) => {
    const host = hosts.find((item) => item.id === booking.host_id);
    const busy = managingId === booking.id;
    // A request whose time passed can still be moved; a meeting that happened can only be removed.
    const active = booking.status === "pending" || (booking.status === "confirmed" && new Date(booking.ends_at) >= new Date());
    return <article key={booking.id} className="rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{booking.guest_name}</h3><Badge variant={booking.status === "pending" ? "secondary" : booking.status === "confirmed" ? "default" : "outline"}>{booking.status}</Badge></div>
          <p className="mt-1 text-sm text-muted-foreground">{booking.guest_email}{booking.guest_phone ? ` · ${booking.guest_phone}` : ""}{booking.company ? ` · ${booking.company}` : ""}</p>
          {booking.project_notes && <p className="mt-3 max-w-2xl whitespace-pre-wrap text-sm">{booking.project_notes}</p>}
        </div>
        <div className="text-left sm:text-right"><p className="font-medium">{formatBooking(booking.starts_at, page?.timezone || "America/Chicago")}</p><p className="text-sm text-muted-foreground">with {host?.display_name || "Team member"}</p>{booking.meeting_url && <a href={booking.meeting_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-primary">Join meeting <ExternalLink size={13} /></a>}</div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
        {booking.status === "pending" && <Button size="sm" disabled={busy} onClick={() => manageBooking(booking, "approve")} className="gap-1.5">{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve</Button>}
        {active && <Button size="sm" variant="outline" disabled={busy} onClick={() => openEditor(booking)} className="gap-1.5"><Pencil size={14} /> Edit</Button>}
        {booking.status === "confirmed" && active && <Button size="sm" variant="outline" onClick={() => addBookingToCalendar(booking)} className="gap-1.5"><CalendarPlus size={14} /> Add to calendar</Button>}
        {active && <Button size="sm" variant="ghost" disabled={busy} onClick={() => manageBooking(booking, "cancel")} className="gap-1.5 text-destructive"><X size={14} /> Cancel</Button>}
        {!active && <Button size="sm" variant="ghost" disabled={busy} onClick={() => manageBooking(booking, "delete")} className="gap-1.5 text-destructive"><Trash2 size={14} /> Delete</Button>}
      </div>
    </article>;
  };

  if (loading || orgLoading) return <AppShell><div className="grid min-h-[60vh] place-items-center"><Loader2 className="animate-spin text-muted-foreground" /></div></AppShell>;
  if (!page) return <AppShell><Header title="Appointment Calendar" subtitle="The scheduler could not be initialized." /></AppShell>;

  return (
    <AppShell>
      <Header title="Appointment Calendar" subtitle="Schedule website prospects, route them to your team, and keep calendars in sync." />
      <div className="space-y-6 p-4 sm:p-6">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
          <div className="rounded-2xl border bg-card p-5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary"><CalendarDays size={22} /></div>
              <div className="min-w-0 flex-1"><p className="font-semibold">Public booking page</p><p className="truncate text-sm text-muted-foreground">{publicUrl}</p></div>
              <Badge variant={page.is_active ? "default" : "secondary"}>{page.is_active ? "Live" : "Paused"}</Badge>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => copy(publicUrl, "link")} className="gap-2">{copied === "link" ? <Check size={15} /> : <Copy size={15} />} Copy link</Button>
              <Button variant="outline" size="sm" asChild className="gap-2"><a href={publicUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Preview</a></Button>
              <Button variant="outline" size="sm" onClick={() => copy(embedCode, "embed")} className="gap-2">{copied === "embed" ? <Check size={15} /> : <Copy size={15} />} Copy website embed</Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:w-64">
            <div className="rounded-2xl border bg-card p-4"><p className="text-2xl font-bold">{upcoming.length}</p><p className="text-xs text-muted-foreground">Upcoming</p></div>
            <div className="rounded-2xl border bg-card p-4"><p className="text-2xl font-bold">{hosts.filter((host) => host.is_enabled).length}</p><p className="text-xs text-muted-foreground">Active hosts</p></div>
          </div>
        </div>

        <Tabs defaultValue="appointments">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="appointments">Appointments</TabsTrigger>
            <TabsTrigger value="team">Team & calendars</TabsTrigger>
            <TabsTrigger value="availability">Availability</TabsTrigger>
            <TabsTrigger value="settings">Page settings</TabsTrigger>
          </TabsList>

          <TabsContent value="appointments" className="mt-5 space-y-4">
            {pending.length > 0 && <section className="space-y-3"><div className="flex items-center gap-2"><h2 className="font-semibold">Awaiting approval</h2><Badge variant="secondary">{pending.length}</Badge></div>{pending.map(bookingCard)}</section>}
            {upcoming.length > 0 && <section className="space-y-3"><h2 className="font-semibold">Confirmed</h2>{upcoming.map(bookingCard)}</section>}
            {pending.length === 0 && upcoming.length === 0 && <div className="rounded-2xl border border-dashed p-12 text-center text-muted-foreground"><CalendarDays className="mx-auto mb-3" /><p>No active appointments yet.</p></div>}
            {past.length > 0 && <details className="rounded-2xl border bg-card"><summary className="cursor-pointer p-5 font-medium">Past and cancelled ({past.length})</summary><div className="space-y-3 border-t p-5">{past.map(bookingCard)}</div></details>}
          </TabsContent>

          <TabsContent value="team" className="mt-5 space-y-5">
            <div className="grid gap-4 lg:grid-cols-2">
              {hosts.map((host) => {
                const connection = connections.find((item) => item.host_id === host.id);
                return <article key={host.id} className="rounded-2xl border bg-card p-5">
                  <div className="flex items-start gap-3"><div className="grid h-10 w-10 place-items-center rounded-full bg-muted"><UserRound size={18} /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{host.display_name}</p>{host.is_default && <Badge>Default</Badge>}</div><p className="truncate text-sm text-muted-foreground">{host.email}</p></div><Switch checked={host.is_enabled} onCheckedChange={(checked) => updateHost(host, { is_enabled: checked })} /></div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {!host.is_default && <Button size="sm" variant="outline" onClick={() => updateHost(host, { is_default: true })}>Make default</Button>}
                    {connection ? <><Badge variant="outline" className="gap-1.5"><Link2 size={12} /> {connection.provider === "google" ? "Google" : "Microsoft 365"} · {connection.account_email}</Badge><CalendarCheckStatus check={calendarChecks[host.id]} onReconnect={() => connectCalendar(host, connection.provider)} onRetry={() => void checkCalendar(host.id)} /><Button size="sm" variant="ghost" onClick={() => disconnect(host.id)}><Unplug size={14} className="mr-1" /> Disconnect</Button></> : <><Button size="sm" variant="outline" onClick={() => connectCalendar(host, "google")}>Connect Google</Button><Button size="sm" variant="outline" onClick={() => connectCalendar(host, "microsoft")}>Connect Microsoft 365</Button></>}
                    {!host.is_default && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => removeHost(host)}><Trash2 size={14} /></Button>}
                  </div>
                </article>;
              })}
            </div>
            <div className="rounded-2xl border bg-card p-5"><h3 className="font-semibold">Add a team member</h3><p className="mt-1 text-sm text-muted-foreground">Only enabled people appear on the public booking page. The current default stays selected until you change it.</p><div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]"><Input placeholder="Display name" value={hostDraft.display_name} onChange={(e) => setHostDraft({ ...hostDraft, display_name: e.target.value })} /><Input type="email" placeholder="team@lvbranding.com" value={hostDraft.email} onChange={(e) => setHostDraft({ ...hostDraft, email: e.target.value })} /><Button onClick={addHost} className="gap-2"><Plus size={16} /> Add</Button></div></div>
          </TabsContent>

          <TabsContent value="availability" className="mt-5 grid gap-5 xl:grid-cols-2">
            <div className="rounded-2xl border bg-card p-5"><h3 className="font-semibold">Weekly hours</h3><div className="mt-4 space-y-4"><div><Label>Team member</Label><Select value={availabilityDraft.host_id} onValueChange={(value) => { const rows = availability.filter((row) => row.host_id === value); setAvailabilityDraft({ host_id: value, weekdays: rows.map((row) => row.weekday), start: rows[0]?.start_time?.slice(0,5) || "09:00", end: rows[0]?.end_time?.slice(0,5) || "17:00" }); }}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{hosts.map((host) => <SelectItem key={host.id} value={host.id}>{host.display_name}</SelectItem>)}</SelectContent></Select></div><div><Label>Available days</Label><div className="mt-2 flex flex-wrap gap-2">{DAYS.map((day) => <button type="button" key={day.value} onClick={() => setAvailabilityDraft((draft) => ({ ...draft, weekdays: draft.weekdays.includes(day.value) ? draft.weekdays.filter((value) => value !== day.value) : [...draft.weekdays, day.value].sort() }))} className={`rounded-lg border px-3 py-2 text-sm ${availabilityDraft.weekdays.includes(day.value) ? "border-primary bg-primary text-primary-foreground" : "border-input"}`}>{day.label.slice(0,3)}</button>)}</div></div><div className="grid grid-cols-2 gap-3"><div><Label>Start</Label><Input type="time" value={availabilityDraft.start} onChange={(e) => setAvailabilityDraft({ ...availabilityDraft, start: e.target.value })} className="mt-1.5" /></div><div><Label>End</Label><Input type="time" value={availabilityDraft.end} onChange={(e) => setAvailabilityDraft({ ...availabilityDraft, end: e.target.value })} className="mt-1.5" /></div></div><Button onClick={saveAvailability} disabled={saving}>Save weekly hours</Button></div></div>
            <div className="rounded-2xl border bg-card p-5"><h3 className="font-semibold">Block time</h3><p className="mt-1 text-sm text-muted-foreground">Use this for vacations, internal meetings, or any time that should not be bookable.</p><div className="mt-4 space-y-4"><div><Label>Team member</Label><Select value={blockDraft.host_id} onValueChange={(value) => setBlockDraft({ ...blockDraft, host_id: value })}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{hosts.map((host) => <SelectItem key={host.id} value={host.id}>{host.display_name}</SelectItem>)}</SelectContent></Select></div><div><Label>Date</Label><Input type="date" value={blockDraft.date} onChange={(e) => setBlockDraft({ ...blockDraft, date: e.target.value })} className="mt-1.5" /></div><div className="grid grid-cols-2 gap-3"><div><Label>Start</Label><Input type="time" value={blockDraft.start} onChange={(e) => setBlockDraft({ ...blockDraft, start: e.target.value })} className="mt-1.5" /></div><div><Label>End</Label><Input type="time" value={blockDraft.end} onChange={(e) => setBlockDraft({ ...blockDraft, end: e.target.value })} className="mt-1.5" /></div></div><div><Label>Reason (private)</Label><Input value={blockDraft.reason} onChange={(e) => setBlockDraft({ ...blockDraft, reason: e.target.value })} className="mt-1.5" /></div><Button onClick={addBlock} variant="outline" className="gap-2"><Clock3 size={16} /> Block time</Button></div></div>
          </TabsContent>

          <TabsContent value="settings" className="mt-5">
            <div className="max-w-3xl rounded-2xl border bg-card p-5 sm:p-7"><div className="mb-6 flex items-center gap-3"><Settings2 className="text-primary" /><div><h3 className="font-semibold">Booking page settings</h3><p className="text-sm text-muted-foreground">Changes update the public link and website embed immediately.</p></div></div><div className="grid gap-5 sm:grid-cols-2">
              <div className="sm:col-span-2"><Label>Page title</Label><Input value={page.title} onChange={(e) => setPage({ ...page, title: e.target.value })} className="mt-1.5" /></div>
              <div className="sm:col-span-2"><Label>Description</Label><Textarea rows={3} value={page.description} onChange={(e) => setPage({ ...page, description: e.target.value })} className="mt-1.5" /></div>
              <div><Label>Appointment length</Label><Select value={String(page.duration_minutes)} onValueChange={(value) => setPage({ ...page, duration_minutes: Number(value) })}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{[15,20,30,45,60,90,120].map((value) => <SelectItem key={value} value={String(value)}>{value} minutes</SelectItem>)}</SelectContent></Select></div>
              <div><Label>Buffer between appointments</Label><Select value={String(page.buffer_minutes)} onValueChange={(value) => setPage({ ...page, buffer_minutes: Number(value) })}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{[0,5,10,15,30,60].map((value) => <SelectItem key={value} value={String(value)}>{value} minutes</SelectItem>)}</SelectContent></Select></div>
              <div>
                <Label htmlFor="minimum-notice">Minimum notice (hours)</Label>
                <Input id="minimum-notice" type="number" min={0} max={720} value={page.minimum_notice_hours} onChange={(e) => setPage({ ...page, minimum_notice_hours: Number(e.target.value) })} className="mt-1.5" />
                {/* Said in what it does: a bare "24" read like a small number, and hid that no
                    time today could be booked. */}
                <p className="mt-1.5 text-xs text-muted-foreground">
                  How far ahead a time must be to be booked. Right now, the earliest anyone can book is {earliestBookable(page.minimum_notice_hours, page.timezone)}.
                </p>
              </div>
              <div><Label>Booking window (days)</Label><Input type="number" min={1} max={365} value={page.booking_window_days} onChange={(e) => setPage({ ...page, booking_window_days: Number(e.target.value) })} className="mt-1.5" /></div>
              <div><Label>Timezone</Label><Select value={page.timezone} onValueChange={(value) => setPage({ ...page, timezone: value })}><SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="America/Chicago">Central Time</SelectItem><SelectItem value="America/New_York">Eastern Time</SelectItem><SelectItem value="America/Denver">Mountain Time</SelectItem><SelectItem value="America/Los_Angeles">Pacific Time</SelectItem><SelectItem value="America/Mexico_City">Mexico City</SelectItem></SelectContent></Select></div>
              <div><Label>Brand color</Label><div className="mt-1.5 flex gap-2"><Input type="color" value={page.brand_color} onChange={(e) => setPage({ ...page, brand_color: e.target.value })} className="w-16 p-1" /><Input value={page.brand_color} onChange={(e) => setPage({ ...page, brand_color: e.target.value })} /></div></div>
              <div className="sm:col-span-2"><Label>After-booking link</Label><Input type="url" value={page.confirmation_url} onChange={(e) => setPage({ ...page, confirmation_url: e.target.value })} className="mt-1.5" /></div>
              <div className="sm:col-span-2 flex items-center justify-between rounded-xl border p-4"><div><p className="font-medium">Public booking is active</p><p className="text-sm text-muted-foreground">Turn this off to pause new appointments.</p></div><Switch checked={page.is_active} onCheckedChange={(checked) => setPage({ ...page, is_active: checked })} /></div>
            </div><Button onClick={savePage} disabled={saving} className="mt-6 gap-2">{saving ? <RefreshCw size={16} className="animate-spin" /> : <Check size={16} />} Save settings</Button></div>
          </TabsContent>
        </Tabs>
      </div>
      <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open && !managingId) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit appointment</DialogTitle>
            <DialogDescription>Update the guest, host, or time. The guest will receive an email with the change.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label htmlFor="edit-appointment-host">Team member</Label><Select value={editDraft.host_id} onValueChange={(value) => setEditDraft({ ...editDraft, host_id: value })}><SelectTrigger id="edit-appointment-host" className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{hosts.filter((host) => host.is_enabled || host.id === editing?.host_id).map((host) => <SelectItem key={host.id} value={host.id}>{host.display_name}</SelectItem>)}</SelectContent></Select></div>
            <div><Label htmlFor="edit-appointment-date">Date</Label><Input id="edit-appointment-date" type="date" value={editDraft.date} onChange={(event) => setEditDraft({ ...editDraft, date: event.target.value })} className="mt-1.5" /></div>
            <div><Label htmlFor="edit-appointment-time">Time</Label><Input id="edit-appointment-time" type="time" value={editDraft.time} onChange={(event) => setEditDraft({ ...editDraft, time: event.target.value })} className="mt-1.5" /></div>
            <div><Label htmlFor="edit-appointment-name">Guest name</Label><Input id="edit-appointment-name" value={editDraft.guest_name} maxLength={160} onChange={(event) => setEditDraft({ ...editDraft, guest_name: event.target.value })} className="mt-1.5" /></div>
            <div><Label htmlFor="edit-appointment-email">Guest email</Label><Input id="edit-appointment-email" type="email" value={editDraft.guest_email} maxLength={320} onChange={(event) => setEditDraft({ ...editDraft, guest_email: event.target.value })} className="mt-1.5" /></div>
            <div><Label htmlFor="edit-appointment-phone">Phone</Label><Input id="edit-appointment-phone" value={editDraft.guest_phone} maxLength={60} onChange={(event) => setEditDraft({ ...editDraft, guest_phone: event.target.value })} className="mt-1.5" /></div>
            <div><Label htmlFor="edit-appointment-company">Company</Label><Input id="edit-appointment-company" value={editDraft.company} maxLength={200} onChange={(event) => setEditDraft({ ...editDraft, company: event.target.value })} className="mt-1.5" /></div>
            <div className="sm:col-span-2"><Label htmlFor="edit-appointment-notes">Project details</Label><Textarea id="edit-appointment-notes" rows={4} value={editDraft.project_notes} maxLength={3000} onChange={(event) => setEditDraft({ ...editDraft, project_notes: event.target.value })} className="mt-1.5" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={Boolean(managingId)}>Cancel</Button>
            <Button onClick={saveBooking} disabled={Boolean(managingId) || !editDraft.guest_name.trim() || !editDraft.guest_email.trim() || !editDraft.date || !editDraft.time}>{managingId ? <Loader2 size={16} className="mr-2 animate-spin" /> : null}Save changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

/** Whether a connected calendar answers, and what to do when it does not. */
function CalendarCheckStatus({ check, onReconnect, onRetry }: {
  check: { ok: boolean; reason?: string } | "checking" | undefined;
  onReconnect: () => void;
  onRetry: () => void;
}) {
  if (!check || check === "checking") {
    return <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 size={12} className="animate-spin" />Checking calendar…</span>;
  }
  if (check.ok) {
    return <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700"><Check size={12} />Answering</span>;
  }
  return (
    <div role="alert" className="basis-full rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
      <p className="font-medium">This calendar isn't answering, so bookings are being refused.</p>
      {check.reason && <p className="mt-1">{check.reason}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={onReconnect}>Reconnect</Button>
        <Button size="sm" variant="ghost" onClick={onRetry}><RefreshCw size={14} className="mr-1" />Check again</Button>
      </div>
    </div>
  );
}
