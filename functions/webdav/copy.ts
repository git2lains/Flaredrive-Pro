import pLimit from "p-limit";

import {
  forbidden,
  insufficientStorage,
  listAll,
  notFound,
  RequestHandlerParams,
  WEBDAV_ENDPOINT,
} from "./utils";
import {
  applyStorageDelta,
  checkQuotaAvailable,
  ensureRootDirectoryMarkers,
  sanitizeVirtualPath,
  SYSTEM_PREFIX,
  toPhysicalPath,
} from "../utils/userStore";

export async function handleRequestCopy(
  params: RequestHandlerParams,
  options?: { skipQuotaCheck?: boolean }
) {
  const { bucket, path, virtualPath, request, env, user } = params;
  if (virtualPath === "" || path === "") {
    return new Response("Bad Request", { status: 400 });
  }

  const dontOverwrite = request.headers.get("Overwrite") === "F";
  const destinationHeader = request.headers.get("Destination");
  if (destinationHeader === null)
    return new Response("Bad Request", { status: 400 });

  let destUrl: URL;
  const reqUrl = new URL(request.url);
  try {
    destUrl = new URL(destinationHeader, request.url);
  } catch {
    return new Response("Bad Request: Invalid Destination URL", { status: 400 });
  }

  // RFC 4918: Reject cross-origin Destination headers with 502 Bad Gateway
  if (destUrl.host !== reqUrl.host) {
    return new Response("Bad Gateway: Cross-host copy not allowed", {
      status: 502,
    });
  }

  const src = await bucket.get(path);
  if (src === null) return notFound();

  const basePrefix = params.endpointPrefix || WEBDAV_ENDPOINT;
  let decodedPathname: string;
  try {
    decodedPathname = destUrl.pathname
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/")
      .replace(/\/$/, "");
  } catch {
    return new Response("Bad Request: Invalid Destination URL", { status: 400 });
  }

  let rawDestVirtual: string;
  if (
    decodedPathname === "/webdav" ||
    decodedPathname.startsWith(WEBDAV_ENDPOINT)
  ) {
    rawDestVirtual = decodedPathname.replace(/^\/webdav\/?/, "");
  } else if (
    basePrefix === "/" &&
    decodedPathname.startsWith("/") &&
    decodedPathname !== "/api" &&
    !decodedPathname.startsWith("/api/")
  ) {
    rawDestVirtual = decodedPathname.slice(1);
  } else {
    return new Response("Bad Request", { status: 400 });
  }

  const destVirtual = sanitizeVirtualPath(rawDestVirtual);
  if (destVirtual === null || destVirtual === "") {
    return new Response("Bad Request", { status: 400 });
  }
  if (destVirtual.startsWith(SYSTEM_PREFIX)) {
    return forbidden("Cannot copy into system path");
  }

  const rootPrefix = user?.rootPath || "";
  const destination = toPhysicalPath(rootPrefix, destVirtual);

  if (
    destination === path ||
    (src.httpMetadata?.contentType === "application/x-directory" &&
      destination.startsWith(path + "/"))
  ) {
    return new Response("Bad Request", { status: 400 });
  }

  const destVirtualParent = destVirtual.replace(/(\/|^)[^/]*$/, "");
  if (destVirtualParent === "" && rootPrefix) {
    await ensureRootDirectoryMarkers(bucket, rootPrefix);
  }

  const destinationExists = await bucket.head(destination);
  if (dontOverwrite && destinationExists) {
    return new Response("Precondition Failed", { status: 412 });
  }

  const isDirectory =
    src.httpMetadata?.contentType === "application/x-directory";

  const depth = request.headers.get("Depth") ?? "infinity";
  const childObjects: R2Object[] = [];
  if (isDirectory) {
    if (depth === "infinity") {
      const prefix = path + "/";
      for await (const object of listAll(bucket, prefix, true)) {
        childObjects.push(object);
      }
    } else if (depth !== "0") {
      return new Response("Bad Request", { status: 400 });
    }
  }

  const totalIncomingBytes =
    src.size + childObjects.reduce((acc, o) => acc + o.size, 0);
  const replacedRootBytes = destinationExists?.size || 0;
  const estimatedNetGain = Math.max(0, totalIncomingBytes - replacedRootBytes);

  if (
    !options?.skipQuotaCheck &&
    user &&
    estimatedNetGain > 0 &&
    !checkQuotaAvailable(user, estimatedNetGain)
  ) {
    return insufficientStorage();
  }

  await bucket.put(destination, src.size === 0 ? "" : src.body, {
    httpMetadata: src.httpMetadata,
    customMetadata: src.customMetadata,
  });

  let actualDelta = src.size - replacedRootBytes;

  if (isDirectory && depth === "infinity" && childObjects.length > 0) {
    const prefix = path + "/";
    const copyChild = async (object: R2Object) => {
      const target = `${destination}/${object.key.slice(prefix.length)}`;
      const existingChild = await bucket.head(target);
      const childSrc = await bucket.get(object.key);
      if (childSrc === null) return 0;
      await bucket.put(target, object.size === 0 ? "" : childSrc.body, {
        httpMetadata: object.httpMetadata,
        customMetadata: object.customMetadata,
      });
      return object.size - (existingChild?.size || 0);
    };
    const limit = pLimit(5);
    const deltas = await Promise.all(
      childObjects.map((obj) => limit(() => copyChild(obj)))
    );
    actualDelta += deltas.reduce((a, b) => a + b, 0);
  }

  if (actualDelta !== 0) {
    await applyStorageDelta(bucket, env, destination, actualDelta);
  }

  if (destinationExists) {
    return new Response(null, { status: 204 });
  } else {
    return new Response("", { status: 201 });
  }
}
