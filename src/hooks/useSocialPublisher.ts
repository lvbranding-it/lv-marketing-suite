import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/hooks/useOrg";
import { defaultScheduleValue, utcToZonedLocal, zonedDateTimeToUtc, type SocialPlatform } from "@/lib/socialPublisher";
import { instagramImage, socialStoragePath } from "@/lib/socialMedia";
import { RESUMABLE_CHUNK, UPLOAD_STOPPED, uploadResumable } from "@/lib/storage/resumableUpload";

import type { SocialCategory } from "@/lib/socialCategories";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";
import type { InstagramFeed } from "../../supabase/functions/_shared/instagram-feed.ts";

const db = supabase as any;

export interface SocialAccount {
  id: string;
  org_id: string;
  platform: SocialPlatform;
  display_name: string;
  username: string | null;
  profile_image_url: string | null;
  /** The Facebook Page this account is, or is linked to; it ties a brand's two accounts together. */
  page_id: string | null;
  /** The client project BOSS reads when it writes this brand's captions. */
  project_id?: string | null;
  status: "active" | "inactive" | "action_required";
  is_selected: boolean;
  capabilities: Record<string, unknown>;
  last_synced_at: string | null;
}

export interface SocialAsset {
  id: string;
  public_url: string;
  /** Missing on posts duplicated before October 7, 2026, which share the original's files. */
  storage_path: string | null;
  mime_type: string | null;
  media_type: "image" | "video";
  position: number;
  /** The cover chosen for a video: Instagram's Reel cover, Facebook's video thumbnail. */
  thumbnail_url: string | null;
}

export interface SocialJob {
  id: string;
  status: string;
  attempt_count: number;
  last_error_category: string | null;
  last_error_message_safe: string | null;
}

export interface SocialVariant {
  id: string;
  platform: SocialPlatform;
  format: string;
  caption: string;
  link_url: string | null;
  /** Instagram's name for a Reel's sound; absent before migration 20261222120000. */
  audio_name?: string | null;
  scheduled_for_utc: string | null;
  publication_status: string;
  provider_post_id: string | null;
  provider_permalink: string | null;
  published_at?: string | null;
  social_account_id: string;
  social_accounts: SocialAccount;
  social_post_assets: SocialAsset[];
  social_publish_jobs: SocialJob[];
}

export interface SocialPost {
  category?: SocialCategory | null;
  id: string;
  title: string;
  internal_notes: string | null;
  workflow_status: string;
  scheduled_timezone: string;
  created_at: string;
  updated_at: string;
  social_post_variants: SocialVariant[];
}

export interface ComposerDraft {
  category?: SocialCategory | null;
  title: string;
  notes: string;
  accountIds: string[];
  facebookCaption: string;
  instagramCaption: string;
  facebookFormat: string;
  instagramFormat: string;
  linkUrl: string;
  scheduledLocal: string;
  timezone: string;
  files: File[];
  /** A cover for the post's video. Without one, Meta uses a frame of the video. */
  cover: File | null;
  /** Names an Instagram Reel's sound, shown instead of "Original audio". */
  audioName: string;
}

export function useSocialPublisherData() {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["social-publisher", org?.id],
    enabled: Boolean(org),
    queryFn: async () => {
      const [accounts, posts, connection, settings, activity] = await Promise.all([
        db.from("social_accounts").select("*").eq("org_id", org!.id).order("platform").order("display_name"),
        db.from("social_posts").select("*, social_post_variants(*, social_accounts(*), social_post_assets(*), social_publish_jobs(*))")
          .eq("org_id", org!.id).order("updated_at", { ascending: false }),
        db.rpc("social_connection_status", { p_org_id: org!.id }),
        db.from("social_publisher_settings").select("*").eq("org_id", org!.id).maybeSingle(),
        db.from("social_activity_log").select("*").eq("org_id", org!.id).order("created_at", { ascending: false }).limit(20),
      ]);
      for (const result of [accounts, posts, connection, settings, activity]) if (result.error) throw result.error;
      return {
        accounts: (accounts.data || []) as SocialAccount[],
        posts: (posts.data || []) as SocialPost[],
        connection: connection.data?.[0] || null,
        settings: settings.data || { org_id: org!.id, timezone: "America/Chicago", approval_required: false },
        activity: activity.data || [],
      };
    },
    staleTime: 15_000,
    refetchInterval: (query) => {
      const posts = (query.state.data as any)?.posts || [];
      return posts.some((post: SocialPost) => ["publishing", "scheduled"].includes(post.workflow_status)) ? 30_000 : false;
    },
  });
}

/**
 * An Instagram account's profile and posts, newest first, a page at a time.
 * `fetchedAt` is when a page was asked for, so a post published since can be
 * told from one Instagram no longer has.
 */
export function useInstagramFeed(accountId: string | undefined) {
  return useInfiniteQuery({
    queryKey: ["instagram-feed", accountId],
    enabled: Boolean(accountId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const fetchedAt = Date.now();
      const { data, error } = await supabase.functions.invoke("social-instagram-feed", { body: { account_id: accountId, cursor: pageParam } });
      if (error) throw await creativeFunctionError(error);
      return { ...(data as InstagramFeed), fetchedAt };
    },
    getNextPageParam: (page) => page.cursor,
    // Meta counts requests, and a profile changes a few times a day.
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

type UploadedAsset = { path: string; url: string; file: File; position: number };

/** One save's uploads: what it has stored, how it is told to stop, and who hears how far it is. */
interface SaveUploads {
  stored: string[];
  signal?: AbortSignal;
  onBytes: (file: File, sent: number) => void;
}

/**
 * Where a file the composer loaded from a post is already stored. An edit that
 * keeps it points at it again; it used to upload every file a second time.
 */
const storedAlready = new WeakMap<File, { path: string; url: string }>();

// The database's reasons for refusing to schedule, in words. A refusal used to
// reach the screen as "Unable to save this post.", which said nothing.
const SCHEDULE_REFUSALS: Record<string, string> = {
  POST_CHANGED: "This post changed since you opened the calendar. Refresh and try again.",
  POST_NOT_MOVABLE: "The publishing schedule is not ready to move. A channel may have started publishing, already been attempted, or have a missing or inactive publishing job. Refresh the calendar and check the post in Content.",
  INVALID_CALENDAR_DATE: "Choose a valid calendar date and timezone.",
  INVALID_CALENDAR_TIME: "That time does not exist on the selected day because of daylight saving. Choose another date or edit the time.",
  POST_VALIDATION_FAILED: "The post could not be scheduled. The time must be more than a minute away, and every destination must be switched on, connected, and have its media.",
  APPROVAL_REQUIRED: "This workspace needs approval before scheduling. Save the draft and submit it for review.",
  POST_NOT_SCHEDULABLE: "This post is already scheduled or published.",
  POST_NOT_EDITABLE: "This post can no longer be edited: part of it is published, or being published right now. Duplicate it instead.",
  NOT_AUTHORIZED: "Managers and administrators schedule posts, and edit posts that are in review, approved or scheduled.",
  INVALID_WORKFLOW_TRANSITION: "This post has already moved on. Refresh the page to see where it is.",
};

function saveError(error: unknown): Error {
  if (error instanceof Error) return error;
  const message = typeof (error as { message?: unknown })?.message === "string" ? (error as { message: string }).message : "";
  return new Error(SCHEDULE_REFUSALS[message] || message || "Unable to save this post.");
}

async function uploadAsset(orgId: string, postId: string, file: File, position: number, uploads: SaveUploads): Promise<UploadedAsset> {
  const existing = storedAlready.get(file);
  if (existing) return { ...existing, file, position };
  const safeName = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-100);
  const path = `${orgId}/${postId}/${crypto.randomUUID()}-${safeName}`;
  if (uploads.signal?.aborted) throw new Error(UPLOAD_STOPPED);
  if (file.size > RESUMABLE_CHUNK) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error("Your session has ended. Sign in again and retry.");
    await uploadResumable({
      bucket: "social-media", objectName: path, file, contentType: file.type,
      auth: { accessToken: session.access_token }, signal: uploads.signal,
      onProgress: (sent) => uploads.onBytes(file, sent),
    });
  } else {
    const { error } = await supabase.storage.from("social-media").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    uploads.onBytes(file, file.size);
  }
  uploads.stored.push(path);
  const { data } = supabase.storage.from("social-media").getPublicUrl(path);
  return { path, url: data.publicUrl, file, position };
}

async function uploadAssets(orgId: string, postId: string, files: File[], uploads: SaveUploads) {
  const uploaded: UploadedAsset[] = [];
  for (let index = 0; index < files.length; index++) uploaded.push(await uploadAsset(orgId, postId, files[index], index, uploads));
  return uploaded;
}

/**
 * Instagram's media: a JPEG copy of any image Instagram cannot take as it is
 * (PNG, WebP, wider than 1440 pixels or over 8 MB), uploaded alongside the
 * original, which Facebook keeps. Files that already fit are not uploaded twice.
 */
async function instagramAssets(orgId: string, postId: string, uploaded: UploadedAsset[], uploads: SaveUploads) {
  const result: UploadedAsset[] = [];
  for (const asset of uploaded) {
    const copy = await instagramImage(asset.file);
    result.push(copy === asset.file ? asset : await uploadAsset(orgId, postId, copy, asset.position, uploads));
  }
  return result;
}

/** The composer's fields for an existing post, without its media (see loadPostMedia). */
export function draftFromPost(post: SocialPost, fallbackTimezone: string): ComposerDraft {
  const facebook = post.social_post_variants.find((variant) => variant.platform === "facebook");
  const instagram = post.social_post_variants.find((variant) => variant.platform === "instagram");
  const timezone = post.scheduled_timezone || fallbackTimezone;
  const scheduled = post.social_post_variants.map((variant) => variant.scheduled_for_utc).find(Boolean);
  return {
    category: post.category ?? null,
    title: post.title,
    notes: post.internal_notes ?? "",
    accountIds: post.social_post_variants.map((variant) => variant.social_account_id),
    facebookCaption: facebook?.caption ?? "",
    instagramCaption: instagram?.caption ?? "",
    facebookFormat: facebook?.format ?? "image",
    instagramFormat: instagram?.format ?? "image",
    linkUrl: facebook?.link_url ?? "",
    scheduledLocal: scheduled ? utcToZonedLocal(scheduled, timezone) : defaultScheduleValue(),
    timezone,
    files: [],
    cover: null,
    audioName: instagram?.audio_name ?? "",
  };
}

/** A post's video cover as a file, so an edit keeps it; null when it has none. */
export async function loadPostCover(post: SocialPost): Promise<File | null> {
  const url = post.social_post_variants.flatMap((variant) => variant.social_post_assets ?? []).find((asset) => asset.thumbnail_url)?.thumbnail_url;
  if (!url) return null;
  const response = await fetch(url);
  if (!response.ok) throw new Error("The video's cover could not be loaded.");
  const blob = await response.blob();
  const file = new File([blob], "cover.jpg", { type: blob.type || "image/jpeg" });
  const path = socialStoragePath(url);
  if (path) storedAlready.set(file, { path, url });
  return file;
}

/**
 * A post's media as files, in order, so the composer can show and change it.
 * Facebook's copies are the originals; Instagram's may be its JPEG copies,
 * used only when the post has no Facebook version.
 */
export async function loadPostMedia(post: SocialPost): Promise<File[]> {
  const variant = post.social_post_variants.find((item) => item.platform === "facebook" && item.social_post_assets?.length)
    ?? post.social_post_variants.find((item) => item.social_post_assets?.length);
  const assets = [...(variant?.social_post_assets ?? [])].sort((a, b) => a.position - b.position);
  return Promise.all(assets.map(async (asset, index) => {
    const response = await fetch(asset.public_url);
    if (!response.ok) throw new Error("A media file of this post could not be loaded.");
    const blob = await response.blob();
    const stored = asset.storage_path || decodeURIComponent(new URL(asset.public_url).pathname);
    const name = (stored.split("/").pop() || `media-${index + 1}`).replace(/^[0-9a-f-]{36}-/, "");
    const file = new File([blob], name, { type: asset.mime_type || blob.type, lastModified: index });
    if (asset.storage_path) storedAlready.set(file, { path: asset.storage_path, url: asset.public_url });
    return file;
  }));
}

/**
 * Saves the composer: a new post, or new content for an existing one.
 *
 * Edits replace content and optionally schedule in one transaction. Failed
 * edits preserve the previous content and publishing jobs. A new post that is
 * saved but cannot be scheduled stays as a draft, with the reason in
 * `notScheduled`: its media may have taken minutes to upload.
 */
export function useCreateSocialPost() {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, schedule, postId, signal, onUpload }: {
      draft: ComposerDraft; schedule: boolean; postId?: string;
      /** Stops the uploads and saves nothing. Has no effect once they are done. */
      signal?: AbortSignal;
      /** The share of the media uploaded, from 0 to 1. */
      onUpload?: (share: number) => void;
    }) => {
      if (!org) throw new Error("Workspace unavailable");
      const fields = { category: draft.category ?? null, title: draft.title.trim(), internal_notes: draft.notes.trim() || null, scheduled_timezone: draft.timezone };

      let post: { id: string };
      let previousFiles: { storage_path: string | null; public_url: string; thumbnail_url: string | null }[] = [];
      if (postId) {
        const { data: previous, error: previousError } = await db.from("social_post_variants")
          .select("id, social_post_assets(storage_path, public_url, thumbnail_url)").eq("social_post_id", postId);
        if (previousError) throw saveError(previousError);
        previousFiles = (previous || []).flatMap((variant: { social_post_assets: { storage_path: string | null; public_url: string; thumbnail_url: string | null }[] }) =>
          variant.social_post_assets || []);
        post = { id: postId };
      } else {
        const { data: created, error: postError } = await db.from("social_posts").insert({ org_id: org.id, ...fields }).select("*").single();
        if (postError) throw saveError(postError);
        post = created;
      }

      // Every file stored for this save, removed again if it fails: the post
      // used to be deleted on failure while its media stayed in storage.
      const stored: string[] = [];
      const sentBytes = new Map(draft.files.filter((file) => !storedAlready.has(file)).map((file) => [file, 0]));
      const totalBytes = [...sentBytes.keys()].reduce((total, file) => total + file.size, 0);
      const uploads: SaveUploads = {
        stored, signal,
        onBytes: (file, sent) => {
          if (!sentBytes.has(file)) return;
          sentBytes.set(file, sent);
          onUpload?.(Math.min(1, [...sentBytes.values()].reduce((total, bytes) => total + bytes, 0) / totalBytes));
        },
      };
      try {
        const uploaded = await uploadAssets(org.id, post.id, draft.files, uploads);
        // The cover belongs to the post's first video, as a JPEG: Instagram takes
        // no other format for a Reel cover. Both platforms get the same file.
        const firstVideo = uploaded.find((asset) => asset.file.type.startsWith("video/"));
        const cover = firstVideo && draft.cover
          ? await uploadAsset(org.id, post.id, await instagramImage(draft.cover), firstVideo.position, uploads)
          : null;
        const { data: accounts, error: accountError } = await db.from("social_accounts").select("id,platform").in("id", draft.accountIds).eq("org_id", org.id);
        if (accountError) throw accountError;
        const scheduledUtc = schedule ? zonedDateTimeToUtc(draft.scheduledLocal, draft.timezone) : null;
        const audioName = draft.instagramFormat === "reel" ? draft.audioName.trim().slice(0, 100) : "";
        const variants = (accounts || []).map((account: { id: string; platform: SocialPlatform }) => ({
          org_id: org.id, social_post_id: post.id, social_account_id: account.id, platform: account.platform,
          format: account.platform === "facebook" ? draft.facebookFormat : draft.instagramFormat,
          caption: account.platform === "facebook" ? draft.facebookCaption : draft.instagramCaption,
          link_url: account.platform === "facebook" && draft.linkUrl ? draft.linkUrl : null,
          scheduled_for_utc: scheduledUtc,
          // Sent only when set, so posts still save where its column is not added yet.
          ...(account.platform === "instagram" && audioName ? { audio_name: audioName } : {}),
        }));
        let savedVariants = variants.map((variant: typeof variants[number]) => ({ ...variant, id: crypto.randomUUID() }));
        if (!postId) {
          const { data, error } = await db.from("social_post_variants").insert(savedVariants).select("id,platform");
          if (error) throw error;
          savedVariants = data;
        }
        const forInstagram = savedVariants.some((variant: { platform: SocialPlatform }) => variant.platform === "instagram")
          ? await instagramAssets(org.id, post.id, uploaded, uploads)
          : uploaded;
        const assets = (savedVariants || []).flatMap((variant: { id: string; platform: SocialPlatform }) => (variant.platform === "instagram" ? forInstagram : uploaded).map((asset) => ({
          org_id: org.id, post_variant_id: variant.id, storage_path: asset.path, public_url: asset.url,
          position: asset.position, media_type: asset.file.type.startsWith("video/") ? "video" : "image",
          mime_type: asset.file.type, file_size_bytes: asset.file.size,
          thumbnail_url: cover && asset.position === firstVideo?.position ? cover.url : null,
        })));
        if (postId) {
          const { error } = await db.rpc("social_save_post_edit", {
            p_post_id: postId, p_fields: fields, p_variants: savedVariants,
            p_assets: assets, p_schedule: schedule,
          });
          if (error) throw error;
        } else if (assets.length) {
          const { error: assetError } = await db.from("social_post_assets").insert(assets);
          if (assetError) throw assetError;
        }
      } catch (error) {
        if (!postId) await db.from("social_posts").delete().eq("id", post.id);
        if (stored.length) await supabase.storage.from("social-media").remove(stored).catch(() => undefined);
        throw saveError(error);
      }

      // The earlier media is removed unless another post still shows it: a
      // duplicate shares its original's files.
      if (previousFiles.length) {
        const urls = [...new Set(previousFiles.map((file) => file.public_url))];
        const { data: stillUsed, error: usageError } = await db.from("social_post_assets").select("public_url").in("public_url", urls);
        const used = new Set((stillUsed || []).map((asset: { public_url: string }) => asset.public_url));
        const unused = [...new Set(previousFiles.filter((file) => file.storage_path && !used.has(file.public_url)).map((file) => file.storage_path as string))];
        if (!usageError && unused.length) await supabase.storage.from("social-media").remove(unused).catch(() => undefined);
        // A replaced cover goes the same way, unless a duplicate still shows it.
        const covers = [...new Set(previousFiles.map((file) => file.thumbnail_url).filter((url): url is string => Boolean(url)))];
        if (covers.length) {
          const { data: coversUsed, error: coverError } = await db.from("social_post_assets").select("thumbnail_url").in("thumbnail_url", covers);
          const kept = new Set((coversUsed || []).map((asset: { thumbnail_url: string }) => asset.thumbnail_url));
          const gone = covers.filter((url) => !kept.has(url)).map(socialStoragePath).filter((path): path is string => Boolean(path));
          if (!coverError && gone.length) await supabase.storage.from("social-media").remove(gone).catch(() => undefined);
        }
      }

      if (schedule && !postId) {
        const { error: scheduleError } = await db.rpc("social_schedule_post", { p_post_id: post.id });
        if (scheduleError) return { ...post, notScheduled: saveError(scheduleError).message };
      }
      return { ...post, notScheduled: null };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["social-publisher", org?.id] }),
  });
}

export function useSocialAction() {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["social-publisher", org?.id] });
  return {
    transition: useMutation({
      mutationFn: async ({ postId, action, comment }: { postId: string; action: string; comment?: string }) => {
        const { data, error } = await db.rpc("social_transition_post", { p_post_id: postId, p_action: action, p_comment: comment || null });
        if (error) throw saveError(error);
        return data;
      }, onSuccess: refresh,
    }),
    retry: useMutation({
      mutationFn: async (jobId: string) => {
        const { error } = await db.rpc("social_retry_publish_job", { p_job_id: jobId });
        if (error) throw error;
        const result = await supabase.functions.invoke("social-publish", { body: { job_id: jobId } });
        if (result.error) throw result.error;
        return result.data;
      }, onSuccess: refresh,
    }),
    schedule: useMutation({
      mutationFn: async ({ postId, scheduledLocal, timezone }: { postId: string; scheduledLocal: string; timezone: string }) => {
        const scheduled = zonedDateTimeToUtc(scheduledLocal, timezone);
        const { error: variantError } = await db.from("social_post_variants").update({ scheduled_for_utc: scheduled }).eq("social_post_id", postId);
        if (variantError) throw saveError(variantError);
        const { data, error } = await db.rpc("social_schedule_post", { p_post_id: postId });
        if (error) throw saveError(error);
        return data;
      }, onSuccess: refresh,
    }),
    duplicate: useMutation({
      mutationFn: async (post: SocialPost) => {
        if (!org) throw new Error("Workspace unavailable");
        const { data: copy, error } = await db.from("social_posts").insert({
          org_id: org.id, title: `${post.title} (Copy)`, internal_notes: post.internal_notes,
          category: post.category ?? null, scheduled_timezone: post.scheduled_timezone, workflow_status: "draft",
        }).select("id").single();
        if (error) throw error;
        const variants = post.social_post_variants.map((variant) => ({
          org_id: org.id, social_post_id: copy.id, social_account_id: variant.social_account_id,
          platform: variant.platform, format: variant.format, caption: variant.caption,
          ...(variant.audio_name ? { audio_name: variant.audio_name } : {}),
        }));
        const { data: saved, error: variantError } = await db.from("social_post_variants").insert(variants).select("id,platform");
        if (variantError) throw variantError;
        const assets = (saved || []).flatMap((variant: any) => {
          const source = post.social_post_variants.find((item) => item.platform === variant.platform);
          return (source?.social_post_assets || []).map((asset) => ({
            org_id: org.id, post_variant_id: variant.id, public_url: asset.public_url,
            storage_path: asset.storage_path, mime_type: asset.mime_type,
            position: asset.position, media_type: asset.media_type, thumbnail_url: asset.thumbnail_url ?? null,
          }));
        });
        if (assets.length) await db.from("social_post_assets").insert(assets);
        return copy.id;
      }, onSuccess: refresh,
    }),
    connect: useMutation({
      mutationFn: async () => {
        if (!org) throw new Error("Workspace unavailable");
        const { data, error } = await supabase.functions.invoke("social-meta-oauth", { body: { org_id: org.id, action: "connect" } });
        if (error) throw error;
        if (!data?.url) throw new Error(data?.error || "Meta authorization is unavailable");
        window.location.assign(data.url);
      },
    }),
    sync: useMutation({
      mutationFn: async () => {
        if (!org) throw new Error("Workspace unavailable");
        const { data, error } = await supabase.functions.invoke("social-meta-oauth", { body: { org_id: org.id, action: "sync" } });
        if (error) throw error;
        return data;
      }, onSuccess: refresh,
    }),
    disconnect: useMutation({
      mutationFn: async () => {
        if (!org) throw new Error("Workspace unavailable");
        const { data, error } = await supabase.functions.invoke("social-meta-oauth", { body: { org_id: org.id, action: "disconnect" } });
        if (error) throw error;
        return data;
      }, onSuccess: refresh,
    }),
    selectAccount: useMutation({
      mutationFn: async ({ accountId, selected }: { accountId: string; selected: boolean }) => {
        const { error } = await db.from("social_accounts").update({ is_selected: selected }).eq("id", accountId);
        if (error) throw error;
      }, onSuccess: refresh,
    }),
  };
}

/** Calendar changes never reopen content or invalidate its approval. */
export function useSocialCalendarActions() {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["social-publisher", org?.id] });
  const category = useMutation({
    mutationFn: async ({ postId, category }: { postId: string; category: SocialCategory | null }) => {
      if (!org) throw new Error("Workspace unavailable");
      const { error } = await db.from("social_posts").update({ category }).eq("id", postId).eq("org_id", org.id).select("id").single();
      if (error) throw saveError(error);
    }, onSuccess: refresh,
  });
  const move = useMutation({
    mutationFn: async ({ post, variantId, date, timezone }: { post: SocialPost; variantId: string; date: string; timezone: string }) => {
      const { error } = await db.rpc("social_reschedule_post", {
        p_post_id: post.id, p_anchor_variant_id: variantId, p_target_date: date,
        p_timezone: timezone, p_expected_updated_at: post.updated_at,
      });
      if (error) throw saveError(error);
    }, onSettled: refresh,
  });
  return { category, move };
}
