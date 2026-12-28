import { describe, expect, it } from "vitest";
import { nextSelectionName, photosForDuplicate, removableFiles, wasPicked, type PhotoToCarry } from "./duplicate";
import type { PhotoStatus } from "@/integrations/supabase/types";

const photo = (name: string, status: PhotoStatus, display_order: number): PhotoToCarry => ({
  storage_path: `org/session/${name}`,
  thumb_path: `org/session/${name}.thumb.jpg`,
  preview_path: null,
  file_name: name,
  file_size: 1000,
  mime_type: "image/jpeg",
  display_order,
  status,
});

describe("what a duplicate offers the client", () => {
  // In shoot order: c, a, d, b. The client picked a; the team is editing d.
  const shoot = [photo("a.jpg", "selected", 1), photo("b.jpg", "not_selected", 3), photo("c.jpg", "not_selected", 0), photo("d.jpg", "editing", 2)];

  it("counts a photo as picked whatever the team has done with it since", () => {
    expect((["selected", "editing", "ready", "ready_for_download"] as PhotoStatus[]).every(wasPicked)).toBe(true);
    expect(wasPicked("not_selected")).toBe(false);
  });

  it("leaves out what was picked before, keeps the shoot's order and numbers it again", () => {
    const carried = photosForDuplicate(shoot, "unpicked");
    expect(carried.map((item) => [item.file_name, item.display_order])).toEqual([["c.jpg", 0], ["b.jpg", 1]]);
  });

  it("offers every photo when asked, each starting unpicked", () => {
    const carried = photosForDuplicate(shoot, "all");
    expect(carried.map((item) => item.file_name)).toEqual(["c.jpg", "a.jpg", "d.jpg", "b.jpg"]);
    // No status travels: the new session's photos take the default, not selected.
    expect(carried.every((item) => !("status" in item))).toBe(true);
  });

  it("points at the original's files rather than copying them", () => {
    const [first] = photosForDuplicate(shoot, "all");
    expect(first).toMatchObject({ storage_path: "org/session/c.jpg", thumb_path: "org/session/c.jpg.thumb.jpg", preview_path: null });
  });
});

describe("the duplicate's name", () => {
  it("counts the selections", () => {
    expect(nextSelectionName("Smith Wedding")).toBe("Smith Wedding, Selection 2");
    expect(nextSelectionName("Smith Wedding, Selection 2")).toBe("Smith Wedding, Selection 3");
    // A name saved before the dash was dropped still counts on.
    expect(nextSelectionName("Smith Wedding — Selection 2")).toBe("Smith Wedding, Selection 3");
    expect(nextSelectionName("  Brand shoot  ")).toBe("Brand shoot, Selection 2");
  });
});

describe("deleting shared photos", () => {
  it("keeps every file another session still shows", () => {
    const files = removableFiles(["org/s1/a.jpg", "org/s1/b.jpg", "org/s1/a.jpg"], new Set(["org/s1/b.jpg"]));
    expect(files).toEqual(["org/s1/a.jpg", "org/s1/a.jpg.thumb.jpg", "org/s1/a.jpg.preview.jpg"]);
    expect(removableFiles(["org/s1/b.jpg"], new Set(["org/s1/b.jpg"]))).toEqual([]);
  });
});
