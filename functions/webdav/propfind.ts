import {
  escapeXml,
  listAll,
  RequestHandlerParams,
  ROOT_OBJECT,
  WEBDAV_ENDPOINT,
} from "./utils";
import { computeShareUid, createShareToken } from "../utils/crypto";
import { getShareSecret, toVirtualPath, UserRecord } from "../utils/userStore";

type DavProperties = {
  creationdate: string | undefined;
  displayname: string | undefined;
  getcontentlanguage: string | undefined;
  getcontentlength: string | undefined;
  getcontenttype: string | undefined;
  getetag: string | undefined;
  getlastmodified: string | undefined;
  resourcetype: string;
  "quota-used-bytes"?: string;
  "quota-available-bytes"?: string;
  "fd:thumbnail": string | undefined;
  "fd:share"?: string | undefined;
};

function fromR2Object(
  object: R2Object | typeof ROOT_OBJECT,
  includeQuotaForUser?: UserRecord | null
): DavProperties {
  const isDir =
    object === ROOT_OBJECT ||
    object.httpMetadata?.contentType === "application/x-directory";

  const props: DavProperties = {
    creationdate: object.uploaded.toUTCString(),
    displayname: object.httpMetadata?.contentDisposition,
    getcontentlanguage: object.httpMetadata?.contentLanguage,
    getcontentlength: object.size.toString(),
    getcontenttype: object.httpMetadata?.contentType,
    getetag: object.etag,
    getlastmodified: object.uploaded.toUTCString(),
    resourcetype: isDir ? "<collection />" : "",
    "fd:thumbnail": object.customMetadata?.thumbnail,
  };

  // RFC 4331 Quota and Size Properties for DAV Collections
  if (isDir && includeQuotaForUser) {
    const used = Math.max(0, Math.floor(includeQuotaForUser.usedBytes || 0));
    props["quota-used-bytes"] = used.toString();
    if (
      includeQuotaForUser.quotaBytes !== null &&
      includeQuotaForUser.quotaBytes > 0
    ) {
      const available = Math.max(
        0,
        Math.floor(includeQuotaForUser.quotaBytes - used)
      );
      props["quota-available-bytes"] = available.toString();
    }
  }

  return props;
}

async function findChildren({
  bucket,
  prefix,
  depth,
}: {
  bucket: R2Bucket;
  prefix: string;
  depth: string;
}) {
  if (!["1", "infinity"].includes(depth)) return [];

  const objects: Array<R2Object> = [];
  for await (const object of listAll(bucket, prefix, depth === "infinity")) {
    objects.push(object);
  }
  return objects;
}

export async function handleRequestPropfind({
  bucket,
  path,
  virtualPath,
  request,
  env,
  user,
  endpointPrefix,
}: RequestHandlerParams) {
  const responseTemplate = `<?xml version="1.0" encoding="utf-8" ?>
<multistatus xmlns="DAV:" xmlns:fd="flaredrive">
{{items}}
</multistatus>`;

  const rootPathPrefix = user?.rootPath || "";

  let rootObject: R2Object | typeof ROOT_OBJECT | null;
  if (virtualPath === "") {
    rootObject = ROOT_OBJECT;
  } else {
    rootObject = await bucket.head(path);
    if (!rootObject) {
      const probe = await bucket.list({ prefix: `${path}/`, limit: 1 });
      if (
        probe.objects.length > 0 ||
        (probe.delimitedPrefixes && probe.delimitedPrefixes.length > 0)
      ) {
        rootObject = {
          ...ROOT_OBJECT,
          key: path,
        };
      }
    }
  }

  if (!rootObject) return new Response("Not found", { status: 404 });

  const isDirectory =
    rootObject === ROOT_OBJECT ||
    rootObject.httpMetadata?.contentType === "application/x-directory";
  const depth = request.headers.get("Depth") ?? "infinity";

  const listPrefix = virtualPath === "" ? rootPathPrefix : `${path}/`;

  const children = !isDirectory
    ? []
    : await findChildren({
        bucket,
        prefix: listPrefix,
        depth,
      });

  const entries: Array<{
    virtualKey: string;
    obj: R2Object | typeof ROOT_OBJECT;
    isRootEntry: boolean;
  }> = [
    {
      virtualKey: virtualPath,
      obj: rootObject,
      isRootEntry: true,
    },
  ];

  for (const child of children) {
    const childVirtual = toVirtualPath(rootPathPrefix, child.key);
    if (childVirtual !== null && childVirtual !== "") {
      entries.push({
        virtualKey: childVirtual,
        obj: child,
        isRootEntry: false,
      });
    }
  }

  const basePrefix = endpointPrefix || WEBDAV_ENDPOINT;
  const encodedHrefPath = (vKey: string) =>
    vKey
      ? `${basePrefix}${vKey
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`
      : basePrefix;

  const shareSecret = getShareSecret(env);
  const shareOwner = user ? user.username : "";
  const ownerUid = shareSecret
    ? await computeShareUid(shareOwner, shareSecret)
    : null;
  const PROPFIND_PREVIEW_TTL_SECONDS = 86400;
  const previewExpiresAtSec =
    Math.floor(Date.now() / 1000) + PROPFIND_PREVIEW_TTL_SECONDS;

  const items = await Promise.all(
    entries.map(async ({ virtualKey, obj, isRootEntry }) => {
      const properties = fromR2Object(obj, isRootEntry ? user : null);
      const isDirObj =
        obj === ROOT_OBJECT ||
        obj.httpMetadata?.contentType === "application/x-directory";
      if (!isDirObj && virtualKey !== "" && shareSecret && ownerUid) {
        properties["fd:share"] = await createShareToken({
          shareSecret,
          username: shareOwner,
          virtualPath: virtualKey,
          size: obj.size,
          uploadedMs: obj.uploaded.getTime(),
          expiresAtSec: previewExpiresAtSec,
          precomputedUid: ownerUid,
        });
      }
      return `
  <response>
    <href>${escapeXml(encodedHrefPath(virtualKey))}</href>
    <propstat>
      <prop>
        ${Object.entries(properties)
          .filter(([_, value]) => value !== undefined)
          .map(([key, value]) => {
            const safeVal =
              key === "resourcetype" ? value! : escapeXml(String(value));
            return `<${key}>${safeVal}</${key}>`;
          })
          .join("\n")}
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>`;
    })
  );

  return new Response(responseTemplate.replace("{{items}}", items.join("")), {
    status: 207,
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
