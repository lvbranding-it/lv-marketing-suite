// These functions send email, create invoices or spend credits in LV Branding's
// name, and load records with the service role, which skips row-level security.
// Being signed in is not enough (client portal accounts are signed in too), and
// neither is owning the record: every new sign-up is given a workspace of its own.
// So the record must be the agency's, and the caller must pass the same rule as
// can_access_branch_record: the team, or the members of the record's branch.

interface Lookup {
  select(columns: string): Lookup;
  eq(column: string, value: string): Lookup;
  maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
}

/** LV Branding's own workspace. */
export const AGENCY_ORG_ID = "0122121e-5dec-446e-92b3-4e85b145910a";

export const NOT_ON_TEAM = "Only the LV Branding team can do this.";

export async function onTeam(
  db: { from(table: string): unknown },
  record: { org_id: string; branch_id: string | null },
  userId: string,
): Promise<boolean> {
  if (record.org_id !== AGENCY_ORG_ID) return false;
  const member = (table: string) => (db.from(table) as Lookup).select("user_id").eq("org_id", record.org_id).eq("user_id", userId);
  const found = async (lookup: Lookup) => {
    const { data, error } = await lookup.maybeSingle();
    // A failed lookup is a fault to report, never a yes.
    if (error) throw new Error("Team membership could not be checked");
    return Boolean(data);
  };
  if (await found(member("team_members"))) return true;
  return record.branch_id ? found(member("branch_team_members").eq("branch_id", record.branch_id)) : false;
}
