import { AGENCY_ORG_ID } from "./team-access.ts";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The contact a brief link was made for, and that link on the app's own address,
 * so an invitation can never carry a button to somewhere else. Null when it is
 * not one of the agency's brief links.
 */
export function intakeInvite(link: unknown, appUrl: string): { contactId: string; url: string } | null {
  let given: URL;
  try {
    given = new URL(String(link));
  } catch {
    return null;
  }
  const contactId = given.searchParams.get("cid") ?? "";
  if (given.pathname !== `/intake/${AGENCY_ORG_ID}` || !UUID.test(contactId)) return null;
  const url = new URL(given.pathname, appUrl);
  url.search = given.search;
  return { contactId, url: url.href };
}
