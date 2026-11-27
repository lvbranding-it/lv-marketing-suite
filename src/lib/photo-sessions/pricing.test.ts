import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chargeLine, photoCharges } from "../../../supabase/functions/_shared/photo-pricing.ts";

describe("what a session bills for the photos picked", () => {
  it("bills the photos past the package", () => {
    expect(photoCharges({ photo_limit: 6, extra_photo_price: "40.00" }, 14)).toEqual({ everyPhoto: false, included: 6, billed: 8, price: 40, total: 320 });
    expect(photoCharges({ photo_limit: 6, extra_photo_price: 40 }, 4).billed).toBe(0);
  });

  it("bills nothing for an unlimited package, as before", () => {
    expect(photoCharges({ photo_limit: 0, extra_photo_price: 40 }, 30)).toMatchObject({ billed: 0, total: 0 });
  });

  /** A client back for more photos after the package was used up in the first session. */
  it("bills every photo when the session has no package", () => {
    const charges = photoCharges({ photo_limit: 6, extra_photo_price: "40.00", charge_every_photo: true }, 5);
    expect(charges).toEqual({ everyPhoto: true, included: 0, billed: 5, price: 40, total: 200 });
    expect(chargeLine(charges)).toBe("Photo selection — 5 photos");
  });

  it("reads a session from before the setting existed as a package session", () => {
    expect(photoCharges({ photo_limit: 2, extra_photo_price: 25 }, 3)).toMatchObject({ everyPhoto: false, billed: 1, total: 25 });
    expect(chargeLine({ everyPhoto: false, billed: 1 })).toBe("Extra photo selection — 1 photo beyond package limit");
  });

  it("rounds to the cent and ignores nonsense", () => {
    expect(photoCharges({ extra_photo_price: "12.345", charge_every_photo: true }, 3).total).toBe(37.04);
    expect(photoCharges({ extra_photo_price: "abc", charge_every_photo: true }, 3)).toMatchObject({ price: 0, total: 0 });
    expect(photoCharges({}, 10)).toMatchObject({ billed: 0, total: 0 });
  });
});

describe("the migration behind it", () => {
  const sql = readFileSync("supabase/migrations/20261127120000_photo_sessions_charge_every_photo.sql", "utf8");

  it("adds the setting off by default, so every session bills as before", () => {
    expect(sql).toContain("add column if not exists charge_every_photo boolean not null default false");
  });

  it("gives the client page the setting and keeps the page able to call it", () => {
    expect(sql).toMatch(/deliverables_ready_at timestamptz,\s+charge_every_photo boolean/);
    expect(sql).toContain("grant execute on function public.get_photo_session_by_token(uuid) to anon, authenticated;");
  });
});
