import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

// Runs the real handlers, with only the database, the calendar and email stood in for.
const day = 86_400_000;
const at = (offset: number) => new Date(Date.now() + offset).toISOString();
const page = { id: "page-1", org_id: "org-1", slug: "consult", timezone: "America/Chicago", duration_minutes: 30 };
const host = { id: "host-1", page_id: "page-1", org_id: "org-1", display_name: "LV Branding’s Team", email: "team@example.test" };
const booked = {
  id: "booking-1", org_id: "org-1", page_id: "page-1", host_id: "host-1", guest_name: "Ana <Smith>", guest_email: "ana@example.test",
  guest_phone: "555", company: null, project_notes: "New website", starts_at: at(2 * day), ends_at: at(2 * day + 1_800_000),
  status: "pending", provider_event_id: null as string | null, meeting_url: null as string | null,
};

function endpoint(name: string, { booking = {}, role = "owner" as string | null, connected = true, busy = false, emailFails = false, rpcError = null as null | { message: string; code?: string } } = {}) {
  let handler!: (request: Request) => Promise<Response>;
  const row = { ...booked, ...booking };
  const order: string[] = [];
  const rows: Record<string, unknown> = {
    appointment_bookings: row, appointment_booking_pages: page, appointment_hosts: host,
    team_members: role && { role }, appointment_calendar_connections: connected ? { id: "c", host_id: "host-1", provider: "google" } : null,
  };
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: "alice" } }, error: null }) },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      order.push(fn);
      if (rpcError) return { data: null, error: rpcError };
      if (fn === "book_public_appointment") return { data: row.id, error: null };
      const status = { approve: "confirmed", cancel: "cancelled" }[args.p_action as string] ?? row.status;
      return { data: { ...row, status }, error: null };
    },
    from: (table: string) => {
      const query = { select: () => query, update: () => query, eq: () => query, single: async () => ({ data: rows[table] }), maybeSingle: async () => ({ data: rows[table] }) };
      return query;
    },
  };
  const calendar = {
    calendarBusyRanges: vi.fn(async () => (busy ? [{ start: row.starts_at, end: row.ends_at }] : [])),
    createCalendarEvent: vi.fn(async () => ({ provider: "google", eventId: "event-1", meetingUrl: "https://meet.test/1" })),
    updateCalendarEvent: vi.fn(async () => ({ provider: "google", eventId: "event-1", meetingUrl: "https://meet.test/1" })),
    deleteCalendarEvent: vi.fn(async () => {}),
    overlaps: (a: string, b: string, c: string, d: string) => new Date(a) < new Date(d) && new Date(b) > new Date(c),
  };
  const emails: { to: string; subject: string; html: string; replyTo?: string }[] = [];
  const network = async (_url: string, options: RequestInit) => {
    if (emailFails) throw new Error("network down");
    const message = JSON.parse(options.body as string);
    emails.push({ to: message.personalizations[0].to[0].email, subject: message.subject, html: message.content[0].value, replyTo: message.reply_to?.email });
    return new Response(null, { status: 202 });
  };
  const compiled = ts.transpileModule(readFileSync(new URL(`../${name}/index.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const requireModule = (id: string) => {
    if (id.includes("http/server")) return { serve: (fn: typeof handler) => { handler = fn; } };
    if (id.includes("supabase-js")) return { createClient: () => db };
    if (id.includes("appointment-calendar")) return calendar;
    throw new Error(`Unexpected import ${id}`);
  };
  new Function("require", "exports", "Deno", "fetch", "console", compiled)(
    requireModule, {}, { env: { get: (key: string) => (key === "APP_URL" ? "https://app.test" : "configured") } }, network, { log: () => {}, error: () => {} },
  );
  const call = (body: Record<string, unknown>) => handler(new Request("https://example.test", { method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify(body) }));
  return { call, calendar, emails, order };
}

const manage = (action: string, options = {}) => {
  const run = endpoint("appointment-management", options);
  return { ...run, response: run.call({ booking_id: "booking-1", action }) };
};
const over = { starts_at: at(-2 * day), ends_at: at(-2 * day + 1_800_000), status: "confirmed", provider_event_id: "event-1" };

describe("asking for an appointment", () => {
  const request = { slug: "consult", host_id: "host-1", guest_name: "Ana <Smith>", guest_email: "ana@example.test", starts_at: booked.starts_at };

  it("tells the guest it is waiting for approval, and tells the host there is a request", async () => {
    const { call, emails, calendar } = endpoint("appointment-booking");
    const response = await call(request);
    expect(await response.json()).toMatchObject({ ok: true, booking: { status: "pending" } });
    expect(emails.map((email) => email.to).sort()).toEqual(["ana@example.test", "team@example.test"]);
    const team = emails.find((email) => email.to === "team@example.test")!;
    expect(team).toMatchObject({ subject: "New appointment request: Ana <Smith>", replyTo: "ana@example.test" });
    expect(team.html).toContain("https://app.test/appointments");
    expect(team.html).toContain("New website");
    expect(team.html).toContain("Ana &lt;Smith&gt;");
    expect(emails.find((email) => email.to === "ana@example.test")!.subject).toContain("received");
    expect(calendar.createCalendarEvent).not.toHaveBeenCalled();
  });

  it("keeps the booking when the emails cannot go out", async () => {
    const { call } = endpoint("appointment-booking", { emailFails: true });
    const response = await call(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it("refuses a time the calendar shows as busy", async () => {
    const { call, order, emails } = endpoint("appointment-booking", { busy: true });
    expect((await call(request)).status).toBe(409);
    expect(order).toEqual([]);
    expect(emails).toEqual([]);
  });
});

describe("managing an appointment", () => {
  it.each([["a team member without the role", "member"], ["someone outside the team", null]])("refuses %s", async (_label, role) => {
    const { response, order, emails } = manage("approve", { role });
    expect((await response).status).toBe(403);
    expect(order).toEqual([]);
    expect(emails).toEqual([]);
  });

  it("approves: puts it on the calendar, then sends the guest the meeting link", async () => {
    const { response, calendar, emails } = manage("approve");
    expect(await (await response).json()).toMatchObject({ ok: true, warning: null, booking: { status: "confirmed", meeting_url: "https://meet.test/1" } });
    expect(calendar.createCalendarEvent).toHaveBeenCalledOnce();
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: "ana@example.test", subject: "Your LV Branding appointment is confirmed" });
    expect(emails[0].html).toContain("https://meet.test/1");
  });

  it("does not approve over something already on the calendar", async () => {
    const { response, order } = manage("approve", { busy: true });
    expect((await response).status).toBe(409);
    expect(order).toEqual([]);
  });

  it("cancels an upcoming one: off the calendar, and the guest is told", async () => {
    const { response, calendar, emails } = manage("cancel", { booking: { status: "confirmed", provider_event_id: "event-1" } });
    expect((await response).status).toBe(200);
    expect(calendar.deleteCalendarEvent).toHaveBeenCalledOnce();
    expect(emails[0].subject).toBe("Your LV Branding appointment was cancelled");
  });

  it.each(["cancel", "delete"])("on %s of one that already happened, leaves the guest and the calendar alone", async (action) => {
    const { response, calendar, emails, order } = manage(action, { booking: over });
    expect((await response).status).toBe(200);
    expect(order).toEqual(["manage_appointment_booking"]);
    expect(calendar.deleteCalendarEvent).not.toHaveBeenCalled();
    expect(emails).toEqual([]);
  });

  it("passes on why the database refused", async () => {
    const { response, emails } = manage("approve", { rpcError: { message: "OUTSIDE_AVAILABLE_HOURS", code: "22023" } });
    expect((await response).status).toBe(409);
    expect(await (await response).json()).toEqual({ error: "OUTSIDE_AVAILABLE_HOURS" });
    expect(emails).toEqual([]);
  });
});
