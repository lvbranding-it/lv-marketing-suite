// What a photo session bills for the photos its client picks.
//
// One rule, read by the client's page, the team's invoice panel and the two
// functions that make the invoice (finalize-session, create-topup-invoice), so
// the figure the client sees is the figure invoiced.
//
// Two ways to sell a session:
// - A package: `photo_limit` photos included, each one past that billed at
//   `extra_photo_price`. A limit of 0 means unlimited, with nothing billed.
// - Every photo billed (`charge_every_photo`): no package, each pick billed at
//   `extra_photo_price`. For a client who comes back for more photos after
//   their package was used up in an earlier session.
//
// No Deno or browser APIs, so the site imports it and the tests run it.

export interface PhotoPricing {
  photo_limit?: number | null;
  extra_photo_price?: number | string | null;
  /** Absent before migration 20261127120000; read as false. */
  charge_every_photo?: boolean | null;
}

export interface PhotoCharges {
  /** Every pick is billed; there is no package. */
  everyPhoto: boolean;
  /** Photos the package includes; 0 for none, or for an unlimited package. */
  included: number;
  /** Picks that are billed. */
  billed: number;
  /** The price of each billed photo. */
  price: number;
  /** billed × price, to the cent. */
  total: number;
}

export function photoCharges(session: PhotoPricing, picked: number): PhotoCharges {
  const price = Math.max(0, Number(session.extra_photo_price ?? 0) || 0);
  const everyPhoto = Boolean(session.charge_every_photo);
  const included = everyPhoto ? 0 : Math.max(0, Math.floor(Number(session.photo_limit ?? 0) || 0));
  const count = Math.max(0, Math.floor(picked));
  const billed = everyPhoto ? count : included > 0 ? Math.max(0, count - included) : 0;
  return { everyPhoto, included, billed, price, total: Math.round(billed * price * 100) / 100 };
}

/** The invoice line for the billed photos. */
export function chargeLine({ everyPhoto, billed }: Pick<PhotoCharges, "everyPhoto" | "billed">) {
  const photos = `${billed} photo${billed === 1 ? "" : "s"}`;
  return everyPhoto ? `Photo selection — ${photos}` : `Extra photo selection — ${photos} beyond package limit`;
}
