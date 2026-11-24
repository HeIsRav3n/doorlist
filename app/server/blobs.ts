// Avatar blob storage. Two modes, chosen by environment:
//
// - BLOB_READ_WRITE_TOKEN set: real Vercel Blob storage. put() stores
//   the bytes under the given key (public access, no random suffix)
//   and returns the public URL; that URL is what gets stored as the
//   avatarImageKey. getUrl() resolves a legacy `avatars/...` key back
//   to its public URL through a prefix list.
// - No token: no blob store exists, so put() returns the bytes as a
//   data URL and that data URL itself is stored as the avatarImageKey.
//   avatarImageUrlOf() in actions-ported.ts returns data: (and http:)
//   keys directly, so avatars keep working with no extra service.
//   The size cap in storeAvatarImage (about 2 MB) keeps the data URL
//   small enough to live in a text column.
import { list, put } from "@vercel/blob";

export type BlobPutOptions = { contentType?: string };

export type BlobStore = {
  put: (
    key: string,
    bytes: Uint8Array,
    opts?: BlobPutOptions,
  ) => Promise<string>;
  getUrl: (key: string) => Promise<string>;
};

function isDirectUrl(key: string): boolean {
  return (
    key.startsWith("data:") ||
    key.startsWith("http://") ||
    key.startsWith("https://")
  );
}

export function createBlobs(): BlobStore {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    return {
      put: async (key, bytes, opts) => {
        const res = await put(key, bytes, {
          access: "public",
          contentType: opts?.contentType,
          addRandomSuffix: false,
        });
        return res.url;
      },
      getUrl: async (key) => {
        if (!key) return "";
        if (isDirectUrl(key)) return key;
        const { blobs } = await list({ prefix: key, limit: 1 });
        return blobs[0]?.url ?? "";
      },
    };
  }
  return {
    put: async (_key, bytes, opts) => {
      const mime = opts?.contentType ?? "image/jpeg";
      return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
    },
    getUrl: async (key) => key,
  };
}
